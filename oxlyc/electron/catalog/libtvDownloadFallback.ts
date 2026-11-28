import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { libtvDownloadCanvases } from "./libtvCanvasBinding";
import { resolveLibtvBin, runLibtvCli } from "./libtvCli";

type LibtvNodeRow = { id: string; name: string; type: string };

function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>; } catch { return null; }
}

function outputNodeRows(value: Record<string, unknown> | null): LibtvNodeRow[] {
  const rows = Array.isArray(value?.nodes) ? value.nodes : [];
  return rows.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const id = String(row.id || "").trim();
    const name = String(row.name || "").trim();
    const type = String(row.type || "").trim();
    if (!id || !/^(?:image|video|audio)$/.test(type) || /^oxlyc-ref-/.test(name)) return [];
    return [{ id, name, type }];
  }).sort((a, b) => Number(b.name.slice(6)) - Number(a.name.slice(6)));
}

function containsExactUrl(value: unknown, wantedUrl: string): boolean {
  if (typeof value === "string") return value === wantedUrl;
  if (Array.isArray(value)) return value.some((item) => containsExactUrl(item, wantedUrl));
  if (value && typeof value === "object") return Object.values(value as Record<string, unknown>)
    .some((item) => containsExactUrl(item, wantedUrl));
  return false;
}

function hasOutputUrl(value: Record<string, unknown> | null, url: string): boolean {
  const data = value?.data && typeof value.data === 'object' ? value.data as Record<string, unknown> : value;
  return [data?.url, data?.result, data?.results].some(field => containsExactUrl(field, url));
}

async function findOutputNodeId(url: string, canvasUuid: string, bin: string): Promise<string | null> {
  const listed = await runLibtvCli(["node", "list", "-p", canvasUuid], { bin, timeoutMs: 30_000 });
  if (listed.code !== 0) throw new Error(`LibTV 节点列表读取失败：${listed.stderr || listed.stdout}`);
  const candidates = outputNodeRows(parseJson(listed.stdout));
  const batchSize = 8;
  for (let index = 0; index < candidates.length; index += batchSize) {
    const batch = candidates.slice(index, index + batchSize);
    const checked = await Promise.all(batch.map(async (candidate) => {
      const detail = await runLibtvCli(["node", candidate.id, "-p", canvasUuid], { bin, timeoutMs: 30_000 });
      if (detail.code !== 0) return null;
      return hasOutputUrl(parseJson(detail.stdout), url) ? candidate.id : null;
    }));
    const found = checked.find(Boolean);
    if (found) return found;
  }
  return null;
}

function firstDownloadedFile(root: string): string | null {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const absolutePath = path.join(root, entry.name);
    if (entry.isFile()) return absolutePath;
    if (entry.isDirectory()) {
      const nested = firstDownloadedFile(absolutePath);
      if (nested) return nested;
    }
  }
  return null;
}

function libtvDownloadArgs(nodeId: string, canvasUuid: string, outputDir: string, modern = true): string[] {
  return [
    "download",
    "-n", nodeId,
    "-p", canvasUuid,
    "-o", outputDir,
    // LibTV 默认的社区下载会重新编码并叠加「AI 生成 / LibTV」标识。
    // 这里必须请求当前登录账号的原链；会员资格仍由 LibTV 账号校验。
    ...(modern ? ['--watermark', 'false'] : ['--without-ai-watermark', '--vip']),
  ];
}

export function isLibtvResultUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && /(^|\.)liblib\.art$/i.test(url.hostname);
  } catch {
    return false;
  }
}

/** HTTP/TLS 直连失败后的官方通道：按远端 URL 找回 LibTV 画布节点，再让 CLI 下载节点资源。 */
export async function downloadLibtvResultViaCli(url: string, maxBytes: number): Promise<Buffer> {
  if (!isLibtvResultUrl(url)) throw new Error("Not a LibTV result URL");
  const bin = resolveLibtvBin();
  const { canvasUuid, nodeId } = await findLibtvOutputNode(url, bin);
  const help = await runLibtvCli(['download', '--help'], { bin, timeoutMs: 10_000 });
  if (help.code !== 0) throw new Error('无法检查 LibTV 下载命令，请检查本机组件。');
  const modern = /--watermark\b/.test(help.stdout);
  if (!modern && !/--without-ai-watermark\b/.test(help.stdout)) throw new Error('LibTV 下载命令不兼容，未尝试下载。');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-libtv-download-"));
  try {
    const downloaded = await runLibtvCli(libtvDownloadArgs(nodeId, canvasUuid, tempRoot, modern), {
      bin,
      timeoutMs: 180_000,
    });
    // Keep the original-file contract. A non-member receives the official policy error;
    // never claim membership or silently replace an original with a watermarked transcode.
    if (downloaded.code !== 0) throw new Error(`LibTV 官方下载失败：${downloaded.stderr || downloaded.stdout}`);
    const filePath = firstDownloadedFile(tempRoot);
    if (!filePath) throw new Error("LibTV 报告下载成功，但没有写出文件");
    const stat = fs.statSync(filePath);
    if (stat.size > maxBytes) throw new Error(`Response too large: ${stat.size} bytes (limit ${maxBytes})`);
    return fs.readFileSync(filePath);
  } finally {
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

/** Resolve the original remote node; never upload a finished video as a substitute for its task. */
export async function findLibtvOutputNode(url: string, bin = resolveLibtvBin()): Promise<{ canvasUuid: string; nodeId: string }> {
  if (!/^https:\/\//i.test(url)) throw new Error('缺少 LibTV 原始成品地址。');
  const canvases = await libtvDownloadCanvases(url);
  for (const candidate of canvases) {
    const nodeId = await findOutputNodeId(url, candidate, bin);
    if (nodeId) return { canvasUuid: candidate, nodeId };
  }
  throw new Error('LibTV 画布中找不到与远端成品地址对应的节点，请确认当前账号和画布。');
}

export const libtvDownloadFallbackTestUtils = { outputNodeRows, containsExactUrl, hasOutputUrl, libtvDownloadArgs };
