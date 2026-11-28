// 视频抽帧（首/尾帧/指定秒）→ 项目素材 oxlyc-local:// URL。
//
// 通用基建：只认「视频 + 取哪一帧 → 图片 URL」，不知道 Seedance / storyboard / 任何 vendor。
// 用途：① 视频接力（前一镜尾帧当后一镜首帧）；② 喂任何需要首尾帧图的模型。
// ffmpeg/ffprobe 复用 export 那套（resolveFfmpegPath + ensureExecutable + probeMediaMetadata），
// 执行位陷阱（memory ffprobe-exec-bit-packaging-trap）由 ensureExecutable 兜。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { resolveFfmpegPath } from "../export/ffmpegPath";
import { probeMediaMetadata } from "../export/mediaProbe";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { findProjectAssetPathByOriginalUrl } from "../assets/projectAssetStore";
import { downloadLibtvResultViaCli, isLibtvResultUrl } from "../catalog/libtvDownloadFallback";
import { hardenedFetch } from "../hardenedFetch";
import { writeAsset } from "../runtime";
import { writeProjectCacheFile } from "../assets/projectCacheFile";
import { runFfmpegProcess } from "./runFfmpegProcess";

export type VideoFrameWhich = "first" | "last" | number;

export type ExtractVideoFramePayload = {
  videoUrl: string;
  which: VideoFrameWhich;
  assetName?: string;
  sceneName?: string;
  projectId: string;
  /** 跳过缓存强制重抽（参考 fingerprintCache 的 forceRerun 语义）。 */
  forceRerun?: boolean;
};

export type ExtractVideoFrameResult = { url: string };

export class VideoFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoFrameError";
  }
}

/** (projectId, videoUrl, which) → oxlyc-local URL。会话内内存缓存，避免同源同帧重复抽。 */
const frameCache = new Map<string, string>();
const cacheKey = (p: ExtractVideoFramePayload) => JSON.stringify([p.projectId, p.videoUrl, p.which, p.assetName, p.sceneName]);

/**
 * 把源视频 URL 解析成磁盘可读的绝对路径；https 下载到 temp（返回 cleanup 删临时文件）。
 * 导出给 detectShotCuts 共用——同一套 oxlyc-local 反解 / SSRF 加固下载 / 绝对路径判定只此一份（P1）。
 */
export async function resolveVideoLocalPath(
  videoUrl: string,
  projectId: string,
): Promise<{ filePath: string; cleanup: () => void }> {
  const noop = () => {};
  if (videoUrl.startsWith("oxlyc-local://")) {
    const abs = absolutePathFromLocalAssetUrl(videoUrl, projectId);
    if (!abs) throw new VideoFrameError("源视频不在当前项目素材里（oxlyc-local 反解失败）");
    return { filePath: abs, cleanup: noop };
  }
  if (/^https?:\/\//i.test(videoUrl)) {
    // 旧时间轴 clip 可能还握着 providerUrl，而视频早已落进项目。
    // 先按 sidecar.originalUrl 找本地原件，避免为了一张胶片条再下整个视频。
    const existingLocalPath = findProjectAssetPathByOriginalUrl(projectId, videoUrl);
    if (existingLocalPath) return { filePath: existingLocalPath, cleanup: noop };
    // SSRF/DoS 加固：走 hardenedFetch（私网/回环拦截 + 重定向终点复检 + 大小/超时上限），
    // 与 importRemoteAsset / readAudioBytes 同源。不限 content-type——relay 常以
    // application/octet-stream 发视频，真伪交给随后的 ffmpeg 解码兜底。
    let result;
    try {
      result = await hardenedFetch(videoUrl, { maxBytes: 300 * 1024 * 1024, timeoutMs: 60_000 });
    } catch (error) {
      if (!isLibtvResultUrl(videoUrl)) {
        throw new VideoFrameError(`源视频下载失败：${error instanceof Error ? error.message : String(error)}`);
      }
      try {
        // LibTV 官方通道的最后兜底；内部强制请求无水印原链。
        const bytes = await downloadLibtvResultViaCli(videoUrl, 300 * 1024 * 1024);
        result = { bytes };
      } catch (fallbackError) {
        const directReason = error instanceof Error ? error.message : String(error);
        const fallbackReason = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        throw new VideoFrameError(`源视频下载失败：${directReason}；LibTV 原链兜底失败：${fallbackReason}`);
      }
    }
    const tmp = path.join(os.tmpdir(), `oxlyc-relay-src-${crypto.randomUUID()}.mp4`);
    fs.writeFileSync(tmp, result.bytes);
    return { filePath: tmp, cleanup: () => { try { fs.unlinkSync(tmp); } catch { /* non-fatal */ } } };
  }
  if (path.isAbsolute(videoUrl) && fs.existsSync(videoUrl)) {
    return { filePath: videoUrl, cleanup: noop };
  }
  throw new VideoFrameError(`无法识别的视频地址：${videoUrl.slice(0, 80)}`);
}

async function extractFramePng(ffmpegPath: string, filePath: string, which: VideoFrameWhich, outPath: string): Promise<void> {
  async function decode(inputSeek: number, outputArgs: string[]): Promise<boolean> {
    await runFfmpegProcess(ffmpegPath, [
      "-y", ...(inputSeek > 0 ? ["-ss", String(inputSeek)] : []), "-i", filePath,
      "-map", "0:V:0", ...outputArgs, "-vsync", "0", "-update", "1", outPath,
    ], (code, stderr) => new VideoFrameError(`ffmpeg 抽帧失败（code ${code}）：${stderr}`));
    return fs.existsSync(outPath) && fs.statSync(outPath).size > 0;
  }

  if (which !== "last") {
    const seconds = which === "first" ? 0 : Math.max(0, which);
    const inputSeek = Math.max(0, seconds - 2);
    const outputSeek = seconds - inputSeek;
    const singleFrame = ["-frames:v", "1"];
    if (outputSeek > 0) singleFrame.unshift("-ss", String(outputSeek));
    if (await decode(inputSeek, singleFrame)) return;
    if (!seconds) throw new VideoFrameError("源视频没有可解码的首帧");
    // 播放器滑到末尾时，currentTime 可以超过最后一帧的时间戳。
  }

  // 时长只用于加速。解码到 EOF，让 image2 覆写同一张 PNG，留下实际最后一帧。
  const meta = await probeMediaMetadata(filePath).catch(() => undefined);
  const tailWindow = Math.max(0.1, 2 / (meta?.fps ?? 25));
  const tailStart = Math.max(0, (meta?.durationSeconds ?? 0) - tailWindow);
  if (tailStart > 0 && await decode(tailStart, [])) return;
  // 容器时长可能包含长音轨，或尾部有稀疏帧。跳转后为空时从头顺序解码。
  if (await decode(0, [])) return;
  throw new VideoFrameError("源视频没有可解码的尾帧");
}

/**
 * 抽一帧落成项目素材。失败一律抛 VideoFrameError —— **绝不返回视频/封面冒充**
 * （resolver 的「不冒充」不变量靠这里兜底：上游拿到 error 就标人话错误、不裸跑）。
 */
export async function extractVideoFrameToAsset(payload: ExtractVideoFramePayload): Promise<ExtractVideoFrameResult> {
  const { videoUrl, which, projectId } = payload;
  if (!videoUrl || typeof videoUrl !== "string") throw new VideoFrameError("缺少源视频地址");
  if (!projectId || typeof projectId !== "string") throw new VideoFrameError("缺少 projectId");
  if (which !== "first" && which !== "last" && !Number.isFinite(which)) throw new VideoFrameError("抽帧位置必须为首帧、尾帧或有效秒数");

  const key = cacheKey(payload);
  if (!payload.forceRerun) {
    const cached = frameCache.get(key);
    if (cached) return { url: cached };
  }

  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) throw new VideoFrameError("找不到 ffmpeg 可执行文件");

  const { filePath, cleanup } = await resolveVideoLocalPath(videoUrl, projectId);
  const outPath = path.join(os.tmpdir(), `oxlyc-frame-${crypto.randomUUID()}.png`);
  try {
    await extractFramePng(ffmpegPath, filePath, which, outPath);
    const bytes = fs.readFileSync(outPath);
    const label = which === "first" ? "first" : which === "last" ? "last" : `at-${which}s`;
    const fileName = payload.assetName ? `${payload.assetName}.png` : `frame-${label}-${crypto.randomUUID().slice(0, 8)}.png`;
    const record = writeAsset(projectId, bytes, fileName, "image/png", {
      sceneName: payload.sceneName || null,
      kind: "generated",
      source: "video-frame",
    }) as { data?: { url?: string } };
    const url = record?.data?.url;
    if (!url) throw new VideoFrameError("抽出的帧图写盘失败");
    frameCache.set(key, url);
    return { url };
  } finally {
    cleanup();
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch { /* non-fatal */ }
  }
}

/** 测试用：清缓存。 */
export function resetVideoFrameCacheForTests(): void {
  frameCache.clear();
}

// ---------- 胶片缩略图条（时间轴 clip 全员真帧的基建） ----------

export type ExtractFilmstripPayload = {
  videoUrl: string;
  projectId: string;
  forceRerun?: boolean;
};

export type ExtractFilmstripResult = {
  url: string;
  /** 横向平铺帧数（固定 16）。渲染层据此把条图映射回源时长。 */
  tiles: number;
  tileHeight: number;
};

export const FILMSTRIP_TILES = 16;
// 素材库会把胶片条第一格放大到 320px 左右；旧值 54px 只够时间轴小条，放大必糊。
// 216px 在清晰度与 16 帧缓存体积之间取平衡，也足够常见素材卡的高 DPI 展示。
export const FILMSTRIP_TILE_HEIGHT = 216;

/** 纯函数：拼 ffmpeg 参数（fps 轻微过采样保证凑满 tiles 帧，tile 只吃前 tiles 帧）。 */
export function buildFilmstripArgs(params: {
  inputPath: string;
  outPath: string;
  durationSeconds: number;
  tiles?: number;
  tileHeight?: number;
}): string[] {
  const tiles = Math.max(2, Math.floor(params.tiles ?? FILMSTRIP_TILES));
  const tileHeight = Math.max(16, Math.floor(params.tileHeight ?? FILMSTRIP_TILE_HEIGHT));
  const duration = Math.max(0.2, params.durationSeconds);
  const fps = (tiles / duration) * 1.02;
  return [
    "-y",
    "-i", params.inputPath,
    "-an", "-sn",
    "-vf", `fps=${fps.toFixed(6)},scale=-2:${tileHeight},tile=${tiles}x1`,
    "-frames:v", "1",
    "-q:v", "5",
    params.outPath,
  ];
}

const filmstripCache = new Map<string, ExtractFilmstripResult>();
const filmstripInflight = new Map<string, Promise<ExtractFilmstripResult>>();
const filmstripKey = (p: ExtractFilmstripPayload) => `${p.projectId}::${p.videoUrl}`;

/**
 * 抽 16 帧横向拼条落项目素材（jpg）。会话内缓存 + inflight 去重（时间轴多 clip 同源只抽一次）。
 * 失败抛 VideoFrameError，渲染层回退占位色块——绝不拿别的图冒充。
 */
export async function extractVideoFilmstripToAsset(payload: ExtractFilmstripPayload): Promise<ExtractFilmstripResult> {
  const { videoUrl, projectId } = payload;
  if (!videoUrl || typeof videoUrl !== "string") throw new VideoFrameError("缺少源视频地址");
  if (!projectId || typeof projectId !== "string") throw new VideoFrameError("缺少 projectId");

  const key = filmstripKey(payload);
  if (!payload.forceRerun) {
    const cached = filmstripCache.get(key);
    if (cached) return cached;
    const inflight = filmstripInflight.get(key);
    if (inflight) return inflight;
  }

  const job = (async (): Promise<ExtractFilmstripResult> => {
    const ffmpegPath = resolveFfmpegPath();
    if (!ffmpegPath) throw new VideoFrameError("找不到 ffmpeg 可执行文件");
    const { filePath, cleanup } = await resolveVideoLocalPath(videoUrl, projectId);
    const outPath = path.join(os.tmpdir(), `oxlyc-filmstrip-${crypto.randomUUID()}.jpg`);
    try {
      const meta = await probeMediaMetadata(filePath);
      const duration = typeof meta.durationSeconds === "number" ? meta.durationSeconds : 0;
      if (!Number.isFinite(duration) || duration <= 0) throw new VideoFrameError("无法读取源视频时长，抽不了胶片条");
      await runFfmpegProcess(
        ffmpegPath,
        buildFilmstripArgs({ inputPath: filePath, outPath, durationSeconds: duration }),
        (code, stderr) => new VideoFrameError(`ffmpeg 抽帧失败（code ${code}）：${stderr}`),
      );
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) throw new VideoFrameError("ffmpeg 未产出胶片条");
      const bytes = fs.readFileSync(outPath);
      // 胶片条是**缓存**不是用户素材：写 .oxlyc/cache/ 而非 assets/。
      // （曾写成素材 → 26:1 长条涌进素材库把真素材挤成细线，素材库看着像空的。）
      const { url } = writeProjectCacheFile(projectId, bytes, "filmstrip", ".jpg");
      if (!url) throw new VideoFrameError("胶片条写盘失败");
      const result: ExtractFilmstripResult = { url, tiles: FILMSTRIP_TILES, tileHeight: FILMSTRIP_TILE_HEIGHT };
      filmstripCache.set(key, result);
      return result;
    } finally {
      cleanup();
      try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch { /* non-fatal */ }
    }
  })();
  filmstripInflight.set(key, job);
  try {
    return await job;
  } finally {
    filmstripInflight.delete(key);
  }
}

/** 测试用：清胶片缓存。 */
export function resetFilmstripCacheForTests(): void {
  filmstripCache.clear();
  filmstripInflight.clear();
}
