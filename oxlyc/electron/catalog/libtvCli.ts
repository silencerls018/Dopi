// LibTV（Live TV 无线画布）CLI 进程型 provider 执行器。
// 与 dreamina/codex 同类：当 mapping 的 op 声明 process.parser === "libtv-cli" 时，
// runtime.executeProfileOperation 分流到这里。libtv 的 `node create ... --run` 是**同步阻塞**
// 命令。返回受理快照时使用原节点记录续查。
//
// 结果侧：stdout 里的远程 https 资产 URL 交给现有 buildProfileTaskResult → localizeTaskAsset
// 自动下载成 oxlyc-local:// 资产并写回节点（第三步「结果回显到画布」白送，无需本地下载分支）。

import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ProcessResponse, WriteAsset } from "./processOperation";
import { ensureLibtvCanvas } from "./libtvCanvasBinding";
import { absolutePathFromLocalAssetUrlAnyProject } from "../assets/localAssetFile";
import { hardenedFetch } from "../hardenedFetch";
import { resolveLibtvBin, runLibtvCli, type LibtvFinished } from "./libtvProcess";
import { completeLibtvSubmission, definitiveLibtvResult, trackLibtvWriter } from "./libtvTaskResult";
import { normalizeLibtvOutput } from "./libtvOutput";
import { libtvImageSizing } from "./libtvImageRatios";
import { isImagePortraitRatio } from "../shared/imagePortraitRatios";

export { resolveLibtvBin, runLibtvCli } from "./libtvProcess";

/**
 * --run 偶尔在 LibTV 已完成多图任务后仍不退出。用唯一节点名旁路读取终态；
 * 一旦节点已有结果 URL，就终止滞留进程并把节点 JSON 交给同一个结果解析器。
 */
async function runLibtvGeneration(
  args: string[],
  nodeName: string,
  canvasUuid: string,
  bin: string,
  nodeType: "image" | "video",
): Promise<LibtvFinished> {
  const controller = new AbortController();
  const stopObserver = new AbortController();
  const timeoutMs = 600_000;
  let snapshotByKey: LibtvFinished | undefined;
  let generationFinished = false;
  let detachWriter: (() => void) | undefined;
  let preserveWriter = false;
  // An accepted image can still need its CLI writer after we return a receipt. Bound that
  // process separately from the ten-minute foreground budget, even if no one polls again.
  const childTimeout = nodeType === 'image' ? 2 * 60 * 60 * 1000 : timeoutMs;
  const generation = runLibtvCli(args, { bin, timeoutMs: childTimeout, signal: controller.signal }).finally(() => {
    generationFinished = true;
    detachWriter?.();
  }).then((ran) => {
    const reply = normalizeLibtvOutput(ran.stdout, ran.stderr);
    return snapshotByKey && !reply.nodeKey && !definitiveLibtvResult(reply, nodeType) ? snapshotByKey : ran;
  });
  const observe = (async () => {
    const deadline = Date.now() + timeoutMs;
    let lookup = nodeName;
    while (!generationFinished && Date.now() < deadline) {
      try { await delay(1_500, undefined, { signal: stopObserver.signal }); } catch { break; }
      if (generationFinished) break;
      const snapshot = await runLibtvCli(["node", lookup, "-p", canvasUuid], { bin, timeoutMs: 30_000, signal: stopObserver.signal });
      if (stopObserver.signal.aborted) break;
      if (snapshot.code !== 0) continue;
      const detail = normalizeLibtvOutput(snapshot.stdout, snapshot.stderr);
      if (!detail.nodeKey) {
        const matches = jsonFromCliOutput(snapshot.stdout)?.matches;
        if (lookup === nodeName && Array.isArray(matches) && matches.length === 1 && matches[0]?.name === nodeName) {
          lookup = existingUploadedNodeIdentifier(snapshot.stdout) || lookup;
        }
        continue;
      }
      if (lookup !== nodeName && lookup !== detail.nodeKey) continue;
      lookup = detail.nodeKey;
      snapshotByKey = snapshot;
      if (definitiveLibtvResult(detail, nodeType)) return snapshot;
    }
    if (generationFinished || stopObserver.signal.aborted) return generation;
    preserveWriter = nodeType === 'image';
    if (snapshotByKey || lookup !== nodeName) {
      if (preserveWriter) detachWriter = trackLibtvWriter(canvasUuid, lookup, controller);
      return snapshotByKey || { code: 0, stdout: JSON.stringify({ nodeKey: lookup }), stderr: '' };
    }
    throw new Error('LibTV 在等待时间内未返回可核实的节点。请在原画布按名称 ' + nodeName + ' 查看此次提交。');
  })();
  try {
    return await Promise.race([generation, observe]);
  } finally {
    stopObserver.abort();
    if (!preserveWriter) controller.abort();
  }
}

export { normalizeLibtvOutput, parseJsonObjects, selectLibtvResultUrls } from "./libtvOutput";

let lastNodeTimestamp = 0;

export type StartLibtvInput = {
  prompt: string;
  /** LibTV 模型**名字**（如 "Lib Image"）。`libtv -s model=` 只收 modelName，传 modelKey 会被拒。 */
  modelName: string;
  /** 节点类型：image（文生图/改图）或 video（文生视频/图生视频）。决定 libtv `-t` 参数。 */
  nodeType: "image" | "video";
  /** 标量设置 + 档案产生的 modeType/参考素材数组。 */
  params?: Record<string, unknown>;
  projectId: string;
  writeAsset: WriteAsset;
};

type LibtvModelSchema = {
  properties?: Record<string, { originalField?: unknown; enum?: unknown; default?: unknown; maxLength?: number } | LibtvParamValue[]>;
  config?: {
    settings?: unknown;
    advancedSettings?: unknown;
  };
};

type LibtvParamValue = string | number | boolean;
type LibtvMappedParams = Record<string, LibtvParamValue | Record<string, LibtvParamValue>>;

function schemaFieldNames(group: unknown, nodeType: "image" | "video", modeType?: string): Set<string> {
  if (Array.isArray(group)) return new Set(group.map(String));
  if (typeof group === "string") return new Set([group]);
  if (!group || typeof group !== "object") return new Set();
  const modes = group as Record<string, unknown>;
  const preferred = modes[modeType || (nodeType === "video" ? "text2video" : "text2image")];
  return new Set(Array.isArray(preferred) ? preferred.map(String) : []);
}

/** 把 oxlyc request.params 收敛为当前 LibTV 模型 schema 允许的字段，并按 config 分组。 */
export function mapLibtvParamsToSchema(
  params: Record<string, LibtvParamValue>,
  schema: LibtvModelSchema,
  nodeType: "image" | "video",
  modeType?: string,
): LibtvMappedParams {
  const properties = schema.properties ?? {};
  const settings = schemaFieldNames(schema.config?.settings, nodeType, modeType);
  const advancedSettings = schemaFieldNames(schema.config?.advancedSettings, nodeType, modeType);
  const mapped: LibtvMappedParams = {};
  const settingsValues: Record<string, LibtvParamValue> = {};
  const advancedValues: Record<string, LibtvParamValue> = {};
  const resolved = { ...params };
  const sizing = nodeType === "image" ? libtvImageSizing(schema, resolved.ratio, resolved.output_format) : undefined;
  if (sizing) {
    if ((isImagePortraitRatio(resolved.ratio) || resolved.ratio === "auto") && !sizing.native && !sizing.passThroughRatio) {
      throw new Error(`LibTV 当前模型不支持所选比例 ${resolved.ratio}，请重新选择比例后再生成。`);
    }
    if (sizing.lockResolution) delete resolved.resolution;
    if (sizing.omitFrameSize) delete resolved.frame_size;
  }
  const countProperty = properties.count;
  const countSchema = Array.isArray(countProperty) ? { enum: countProperty } : countProperty;
  const allowedCounts = [...(schemaEnumValues(countSchema?.enum) ?? [])]
    .filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0);
  if (allowedCounts.length) {
    const missing = resolved.count === undefined || resolved.count === "";
    const count = missing
      ? (allowedCounts.includes(Number(countSchema?.default)) ? Number(countSchema?.default) : allowedCounts[0])
      : Number(resolved.count);
    // CLI 的通用缺省是 1，但 MJ 等模型只接受 4。只补缺省，不静默扩大明确指定的付费数量。
    if (!allowedCounts.includes(count)) throw new Error(`LibTV 生成数量 count=${String(resolved.count)} 不受当前模型支持；每批允许：${allowedCounts.join('、')}。请选择允许的数量后再生成。`);
    resolved.count = count;
  }
  for (const [key, value] of Object.entries(resolved)) {
    const rawProperty = properties[key];
    if (!rawProperty) continue;
    const property = Array.isArray(rawProperty) ? { enum: rawProperty } : rawProperty;
    const allowed = schemaEnumValues(property.enum);
    // 指定的图片比例交给 LibTV 校验，其余字段仍过滤老节点遗留的无效枚举值。
    if (allowed && !allowed.has(value) && !(key === "ratio" && sizing?.passThroughRatio)) continue;
    const wireKey = String(property.originalField ?? key);
    if (settings.has(key)) settingsValues[wireKey] = value;
    else if (advancedSettings.has(key)) advancedValues[wireKey] = value;
    else mapped[wireKey] = value;
  }
  if (Object.keys(settingsValues).length) mapped.settings = settingsValues;
  if (Object.keys(advancedValues).length) mapped.advancedSettings = advancedValues;
  return mapped;
}

function jsonFromCliOutput(stdout: string): Record<string, unknown> | null {
  const start = stdout.indexOf("{"); const end = stdout.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>; } catch { return null; }
}

function uploadedNodeIdentifier(stdout: string, fallbackName: string): string {
  const parsed = jsonFromCliOutput(stdout);
  if (!parsed) return fallbackName;
  for (const key of ["nodeKey", "nodeId", "id"]) {
    const value = parsed[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const data = parsed.data;
  if (data && typeof data === "object") {
    for (const key of ["nodeKey", "nodeId", "id", "name"]) {
      const value = (data as Record<string, unknown>)[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return fallbackName;
}

function existingUploadedNodeIdentifier(stdout: string): string | null {
  const parsed = jsonFromCliOutput(stdout);
  if (!parsed || !Array.isArray(parsed.matches) || parsed.matches.length === 0) return null;
  const match = parsed.matches[0];
  if (!match || typeof match !== "object") return null;
  const record = match as Record<string, unknown>;
  for (const key of ["id", "nodeId", "nodeKey", "name"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

async function fileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

const upstreamNodeInFlight = new Map<string, Promise<string>>();

async function reuseOrUploadUpstreamNode(
  localPath: string,
  kind: "image" | "video" | "audio",
  canvasUuid: string,
  bin: string,
): Promise<string> {
  const fingerprint = await fileSha256(localPath);
  const nodeName = `oxlyc-ref-${kind}-${fingerprint.slice(0, 24)}`;
  const reuseKey = `${canvasUuid}:${kind}:${fingerprint}`;
  const existingPending = upstreamNodeInFlight.get(reuseKey);
  if (existingPending) return existingPending;

  const pending = (async () => {
    const lookup = await runLibtvCli(["node", nodeName, "-p", canvasUuid], { bin, timeoutMs: 30_000 });
    // 查询失败时不能盲目上传，否则一次短暂的网络故障就会重新制造重复素材。
    if (lookup.code !== 0) throw new Error(`LibTV 查询参考素材失败：${lookup.stderr || lookup.stdout}`);
    const existing = existingUploadedNodeIdentifier(lookup.stdout);
    if (existing) return existing;
    const uploaded = await runLibtvCli(["upload", nodeName, "-p", canvasUuid, "--resource", localPath, "-t", kind], { bin, timeoutMs: 120_000 });
    if (uploaded.code !== 0) throw new Error(`LibTV 上传参考素材失败：${uploaded.stderr || uploaded.stdout}`);
    return uploadedNodeIdentifier(uploaded.stdout, nodeName);
  })().finally(() => upstreamNodeInFlight.delete(reuseKey));
  upstreamNodeInFlight.set(reuseKey, pending);
  return pending;
}

function extensionForRemote(url: string, kind: "image" | "video" | "audio"): string {
  try {
    const ext = path.extname(new URL(url).pathname);
    if (/^\.[a-z0-9]{1,6}$/i.test(ext)) return ext;
  } catch { /* fallback below */ }
  return kind === "image" ? ".png" : kind === "video" ? ".mp4" : ".mp3";
}

/** 同一画布按文件内容复用 LibTV 资源节点；生成节点用 --left 建边，媒体列表由 CLI 自己汇总。 */
async function prepareUpstreamNodes(
  urls: unknown,
  kind: "image" | "video" | "audio",
  canvasUuid: string,
  bin: string,
  tempRoot: string,
): Promise<string[]> {
  const values = Array.isArray(urls) ? urls : typeof urls === "string" ? [urls] : [];
  const out: string[] = [];
  for (const [index, raw] of values.entries()) {
    const url = String(raw || "").trim(); if (!url) continue;
    let localPath = absolutePathFromLocalAssetUrlAnyProject(url);
    if (!localPath && /^https?:\/\//i.test(url)) {
      const fetched = await hardenedFetch(url, { timeoutMs: 60_000, maxBytes: 200 * 1024 * 1024 });
      localPath = path.join(tempRoot, `remote-${index}${extensionForRemote(fetched.finalUrl || url, kind)}`);
      writeFileSync(localPath, fetched.bytes);
    }
    if (!localPath) throw new Error(`LibTV 无法读取参考素材：${url.slice(0, 160)}`);
    out.push(await reuseOrUploadUpstreamNode(localPath, kind, canvasUuid, bin));
  }
  return out;
}

type LibtvUpstreamNodes = {
  images: readonly string[];
  videos: readonly string[];
  audios: readonly string[];
};

/**
 * oxlyc 编辑器用 @imageN/@videoN/@audioN 表示有序素材；LibTV CLI 的正式引用必须是
 * 已连线上游的 {{Node <nodeKey>}}。只在 LibTV 传输边界转换，画布持久化格式保持不变。
 */
export function projectLibtvPromptReferences(prompt: string, upstream: LibtvUpstreamNodes, schema?: LibtvModelSchema): string {
  const byKind = {
    image: upstream.images,
    video: upstream.videos,
    audio: upstream.audios,
  } as const;
  const projected = prompt.replace(/@(image|video|audio)(\d+)\b/gi, (token, rawKind: string, rawIndex: string) => {
    const kind = rawKind.toLowerCase() as keyof typeof byKind;
    const index = Number(rawIndex) - 1;
    const nodeKey = byKind[kind][index];
    if (!nodeKey) {
      throw new Error(`LibTV 提示词引用 ${token} 没有对应的已上传${kind === "image" ? "图片" : kind === "video" ? "视频" : "音频"}素材`);
    }
    return `{{Node ${nodeKey}}}`;
  });
  const promptField = schema?.properties?.prompt;
  const limit = promptField && !Array.isArray(promptField) ? promptField.maxLength : undefined;
  if (typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0) {
    const length = [...projected].length;
    if (length > limit) throw new Error(`LibTV 当前模型的提示词上限为 ${limit} 个字符，实际提交文本为 ${length} 个字符。请调整提示词或选择支持较长输入的模型。`);
  }
  return projected;
}

function modelSchemaFromOutput(stdout: string, stderr: string): LibtvModelSchema {
  const text = `${stdout}\n${stderr}`;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(`LibTV 模型 schema 响应无效：${text.slice(0, 300)}`);
  const parsed = JSON.parse(text.slice(start, end + 1)) as { schema?: LibtvModelSchema };
  if (!parsed.schema?.properties) throw new Error("LibTV 模型 schema 缺少 properties");
  return parsed.schema;
}

/** 同步生成：建节点 → 指定 Live TV 画布 → 下发模型+提示词+参数 → --run 阻塞等终态。
 *  nodeType 控制 `-t image|video`（即梦式「本地 CLI 进程型」provider，命令在内部拼）。 */
export async function startLibtvOperation(input: StartLibtvInput): Promise<{ response: ProcessResponse; request: unknown }> {
  const bin = resolveLibtvBin();
  const canvasUuid = await ensureLibtvCanvas();
  const schemaResult = await runLibtvCli(["model", input.modelName], { bin, timeoutMs: 30_000 });
  if (schemaResult.code !== 0) throw new Error(`读取 LibTV 模型 schema 失败：${schemaResult.stderr || schemaResult.stdout}`);
  const raw = input.params ?? {};
  const explicitModeType = typeof raw.modeType === "string" ? raw.modeType : "";
  const modeType = explicitModeType || (input.nodeType === "video" ? "text2video" : "text2image");
  const scalar: Record<string, LibtvParamValue> = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") scalar[key] = value;
  const schema = modelSchemaFromOutput(schemaResult.stdout, schemaResult.stderr);
  const params = mapLibtvParamsToSchema(scalar, schema, input.nodeType, modeType);
  if (explicitModeType) params.modeType = modeType;
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "oxlyc-libtv-input-"));
  try {
    const upstreamByKind: LibtvUpstreamNodes = {
      images: await prepareUpstreamNodes(raw.libtv_images, "image", canvasUuid, bin, tempRoot),
      videos: await prepareUpstreamNodes(raw.libtv_videos, "video", canvasUuid, bin, tempRoot),
      audios: await prepareUpstreamNodes(raw.libtv_audios, "audio", canvasUuid, bin, tempRoot),
    };
    const upstreamNodes = [...upstreamByKind.images, ...upstreamByKind.videos, ...upstreamByKind.audios];
    const prompt = projectLibtvPromptReferences(input.prompt, upstreamByKind, schema);
  // 节点名用时间戳，避免同一画布上重名冲突（libtv 显示名需唯一）。
  lastNodeTimestamp = Math.max(Date.now(), lastNodeTimestamp + 1);
  const nodeName = `oxlyc-${lastNodeTimestamp}`;
  const args = [
    "node", "create", nodeName,
    "-t", input.nodeType,
    "-p", canvasUuid,
    "-s", `model=${input.modelName}`,
    "--prompt", prompt,
  ];
  // 官方 CLI 约定：settings/advanced 参数拍平传 -s，由 CLI 按当前 schema 自动归位。
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if ((key === "settings" || key === "advancedSettings") && value && typeof value === "object" && !Array.isArray(value)) {
      for (const [nestedKey, nestedValue] of Object.entries(value)) args.push("-s", `${nestedKey}=${String(nestedValue)}`);
    } else args.push("-s", `${key}=${String(value)}`);
  }
  for (const upstream of upstreamNodes) args.push("--left", upstream);
  args.push("--run");
  const ran = await runLibtvGeneration(args, nodeName, canvasUuid, bin, input.nodeType);
  const response = await completeLibtvSubmission(ran, input.projectId, canvasUuid, input.nodeType, bin);
  return { response, request: { bin: path.basename(bin), args } };
  } finally {
    try { rmSync(tempRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
function schemaEnumValues(value: unknown): Set<LibtvParamValue> | null {
  if (!Array.isArray(value)) return null;
  const values = value.flatMap((entry): LibtvParamValue[] => {
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") return [entry];
    if (entry && typeof entry === "object") {
      const candidate = (entry as { value?: unknown }).value;
      if (typeof candidate === "string" || typeof candidate === "number" || typeof candidate === "boolean") return [candidate];
    }
    return [];
  });
  return values.length ? new Set(values) : null;
}

export const libtvCliTestUtils = {
  existingUploadedNodeIdentifier,
};
