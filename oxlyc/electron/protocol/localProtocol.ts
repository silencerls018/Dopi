import { c0Control } from '../shared/textCharacters';
import { getSelectedPortableRuntime, portableRuntimeRequired } from '../ai/hermes/portableRuntimeBinding';
import { app, net, protocol } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { contentTypeFromPath } from "../assets/assetPaths";
import { resolveProjectRelativePath } from "../projects/repository";
import { previewPathFromUrl } from '../media/previewCachePaths';
import { promptCoverPath } from '../promptLibrary/promptCoverStorage';

let hermesRendererOrigin = '';
export function setHermesRendererOrigin(url: string): void { hermesRendererOrigin = url ? new URL(url).origin : ''; }

function withLocalAssetHeaders(headers?: HeadersInit): Headers {
  const next = new Headers(headers);
  // canvas.toDataURL() 需要 CORS 头，否则 crossOrigin='anonymous' 会污染画布。
  next.set("Access-Control-Allow-Origin", "*");
  next.set("Cross-Origin-Resource-Policy", "cross-origin");
  next.set("Accept-Ranges", "bytes");
  return next;
}

/** oxlyc-local://asset/... → { projectId, 磁盘绝对路径 }。协议处理与懒自愈（ensurePlayableAsset）共用。 */
export function parseLocalAssetUrl(rawUrl: string): { projectId: string; filePath: string } | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "oxlyc-local:" || url.hostname !== "asset") return null;
  // 解码与 localAssetUrl 的「逐段 encodeURIComponent」对称：先按 "/" 切段、再逐段 decode。
  // （此前先整体 decode 再 split，文件名若含被编码的 %2F 会让段边界错位 → 路径错位 404。）
  const segments = url.pathname
    .replace(/^\/+/, "")
    .split("/")
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    });
  const [projectId, ...relativeParts] = segments;
  if (!projectId) return null;
  try {
    const filePath = resolveProjectRelativePath(projectId, relativeParts.join("/"));
    return filePath ? { projectId, filePath } : null;
  } catch {
    // 项目不存在/路径越界（resolveProjectRelativePath 抛）→ 解析失败，调用方按 404/不适用处理。
    return null;
  }
}

function assetPathFromUrl(rawUrl: string): string | null {
  return parseLocalAssetUrl(rawUrl)?.filePath ?? null;
}

/** Native Hermes transcript players use absolute local audio/video paths. */
export function hermesMediaPathFromUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'hermes-media:' || url.hostname !== 'stream' || url.port || url.username || url.password || url.search || url.hash) return null;
    let file = decodeURIComponent(url.pathname.slice(1));
    if (process.platform === 'win32' && /^\/[a-z]:[\\/]/i.test(file)) file = file.slice(1);
    if (!path.isAbsolute(file) || c0Control.test(file)) return null;
    return /^(video|audio)\//.test(contentTypeFromPath(file)) ? file : null;
  } catch { return null; }
}

function hermesDesktopAssetPath(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "oxlyc-local:" || url.hostname !== "hermes") return null;
  const configured = String(process.env.OXLYC_HERMES_DESKTOP_DIST || "").trim();
  const portable = getSelectedPortableRuntime();
  if (portableRuntimeRequired() && !portable) return null;
  const root = portable?.desktop || (configured
    ? path.resolve(configured)
    : app.isPackaged
      ? path.join(process.resourcesPath, "hermes-desktop")
      : path.resolve(app.getAppPath(), ".generated", "hermes-desktop"));
  let relative: string;
  try {
    relative = decodeURIComponent(url.pathname.replace(/^\/+/, "")) || "index.html";
  } catch {
    return null;
  }
  const target = path.resolve(root, relative);
  const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return target === root || target.startsWith(rootPrefix) ? target : null;
}

function hermesDesktopContentType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".html": return "text/html; charset=utf-8";
    case ".js":
    case ".mjs": return "text/javascript; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".json":
    case ".map": return "application/json; charset=utf-8";
    case ".wasm": return "application/wasm";
    case ".woff": return "font/woff";
    case ".woff2": return "font/woff2";
    case ".ttf": return "font/ttf";
    case ".webp": return "image/webp";
    case ".png": return "image/png";
    case ".svg": return "image/svg+xml";
    case ".ico": return "image/x-icon";
    default: return contentTypeFromPath(filePath);
  }
}

type ByteRange = { start: number; end: number };

function parseRangeHeader(rangeHeader: string, size: number): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || size <= 0) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;
  if (!rawStart) {
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }
  const start = Number.parseInt(rawStart, 10);
  const end = rawEnd ? Number.parseInt(rawEnd, 10) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

export async function handleOxlycLocalRequest(request: Request): Promise<Response> {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const hermesFilePath = hermesDesktopAssetPath(request.url);
    const hermesMediaPath = hermesMediaPathFromUrl(request.url);
    const filePath = hermesFilePath || hermesMediaPath || promptCoverPath(request.url) || previewPathFromUrl(request.url) || assetPathFromUrl(request.url);
    if (!filePath) {
      return new Response(null, { status: 404, statusText: "Unsupported oxlyc-local host" });
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return new Response(null, { status: 404 });
    const rangeHeader = request.headers.get("range") || "";
    const range = rangeHeader ? parseRangeHeader(rangeHeader, stat.size) : null;
    if (rangeHeader && !range) {
      return new Response(null, {
        status: 416,
        headers: withLocalAssetHeaders({ "Content-Range": `bytes */${stat.size}` }),
      });
    }
    // 字节流交给 Chromium 的 file loader。不要再把 fs.createReadStream 作为 BodyInit：
    // Electron/undici 在媒体取消或 seek 时会让 Node 流桥重复 close，导致主进程异常退出。
    const fileResponse = await net.fetch(pathToFileURL(filePath).toString(), {
      method: request.method,
      headers: request.headers,
    });
    const headers = withLocalAssetHeaders(fileResponse.headers);
    if (hermesMediaPath) headers.set('Access-Control-Allow-Origin', hermesRendererOrigin && request.headers.get('origin') === hermesRendererOrigin ? hermesRendererOrigin : 'oxlyc-local://hermes');
    headers.set(
      "Content-Type",
      hermesFilePath ? hermesDesktopContentType(filePath) : headers.get("Content-Type") || contentTypeFromPath(filePath),
    );
    if (range) {
      headers.set("Content-Range", `bytes ${range.start}-${range.end}/${stat.size}`);
      headers.set("Content-Length", String(range.end - range.start + 1));
    } else {
      headers.set("Content-Length", String(stat.size));
    }
    // fileResponse.body 已是原生 Web ReadableStream；Response 直接复用它，不创建 Node→Web 流桥。
    return new Response(request.method === "HEAD" ? null : fileResponse.body, {
      status: range ? 206 : fileResponse.status,
      headers,
    });
  } catch {
    return new Response(null, { status: 404, statusText: "Local asset not found" });
  }
}

export function registerLocalProtocol(): void {
  protocol.handle("oxlyc-local", handleOxlycLocalRequest);
  protocol.handle("hermes-media", handleOxlycLocalRequest);
}
