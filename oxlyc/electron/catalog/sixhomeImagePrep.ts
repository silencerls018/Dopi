// 6home 参考图的**上传前压图**。
//
// 为什么必须压：6home 网页端在**浏览器里压缩**——拖进图片后槽位显示「压缩中…」+ 进度条，
// 压缩完才上传（2026-10-31 用户实测截图）。也就是说官网**从不上传原始大图**。
// 纯 HTTP 链路若把 19MB 原图直接传上去，服务端存的就是 19MB，创建任务时那道 10MB 的闸会拒：
//   「File too large (19MB). Max: 10MB」（真机实测，任务 15762 / 15763 都栽在这）。
// 而且超限是**先建任务、先扣积分、再失败**——所以必须在提交前就压到上限内。
//
// 用 Electron 自带的 nativeImage（仓库既有先例：electron/simpai/loraLibrary.ts 就是这么缩图的），
// 不引新依赖：PNG→JPEG 换编码即可大幅瘦身；带透明通道的 PNG 保持 PNG（转 JPEG 会变黑底）。
//
// 浏览器驱动那条链路不需要本模块——它驱动的是真实网页，网页自己会压。

import { nativeImage, type NativeImage } from "electron";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { SIXHOME_FILE_MAX_BYTES, SIXHOME_MAX_EDGE } from "./sixhomeContract";

/**
 * JPEG 画质阶梯（**从高到低**）：闸门是 10MB，而实测 18.8MB 的原图在 q100 下才 7.37MB，
 * 离闸门还有 2.6MB 余量——所以贴着上限保真，不往死里压（q95 才 2.98MB，纯属白丢画质）。
 */
export const SIXHOME_JPEG_QUALITY_LADDER = [100, 98, 95, 90, 85, 80, 72, 64] as const;

/** PNG 签名 + IHDR 头部长度（够读出宽高与 color type）。 */
const PNG_HEADER_BYTES = 26;

function isPng(bytes: Buffer): boolean {
  return (
    bytes.byteLength >= PNG_HEADER_BYTES &&
    bytes.readUInt32BE(0) === 0x89504e47 &&
    bytes.readUInt32BE(4) === 0x0d0a1a0a
  );
}

/**
 * PNG 是否带透明通道（IHDR 的 color type：4=灰度+alpha、6=RGBA）。
 * 带透明的**不能**转 JPEG（透明区会变黑底），只能走缩边长那条路。
 */
export function pngHasAlpha(bytes: Buffer): boolean {
  if (!isPng(bytes)) return false;
  const colorType = bytes[25];
  return colorType === 4 || colorType === 6;
}

/** PNG 的像素尺寸（IHDR 在固定位置，读头即可，不用解码整张图）。非 PNG 返回 null。 */
export function pngPixelSize(bytes: Buffer): { width: number; height: number } | null {
  if (!isPng(bytes)) return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** 按文件名猜 content-type（压完的图会换扩展名，所以要跟着变）。 */
export function sixhomeImageContentType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

/** 一种候选编码方案。 */
export type SixhomeImageCandidate = {
  format: "png" | "jpeg";
  width: number;
  height: number;
  /** JPEG 质量；PNG 不需要。 */
  quality?: number;
};

/**
 * 候选方案列表（纯函数，可单测）：按「先保画质、再降分辨率」的顺序排，执行器挑**第一个**压进上限的。
 *
 * 规则：
 *   - 带透明通道的 PNG → 只走 PNG 缩边长（转 JPEG 会丢透明）；
 *   - 其余 → 先按画质阶梯出 JPEG（原分辨率），JPEG 仍超限再逐档缩边长。
 *
 * 画质阶梯**从最高档往下**排（100 → 98 → 95 → …）：闸门是 10MB，而实测 18.8MB 的原图
 * 在 q100 下才 7.37MB——**离闸门还有 2.6MB 余量**。既然如此就该贴着上限保真，而不是一上来
 * 就压到 2.98MB（q95）去省那点体积。体积小不等于画质好，用户要的是「10MB 之内尽量不损失」。
 */
export function planSixhomeImageCandidates(input: {
  width: number;
  height: number;
  bytes: number;
  hasAlpha: boolean;
  maxEdge?: number;
}): SixhomeImageCandidate[] {
  const maxEdge = input.maxEdge ?? SIXHOME_MAX_EDGE;
  const { width, height } = input;
  if (!width || !height) return [];
  const fit = (scale: number): { width: number; height: number } => ({
    width: Math.max(1, Math.min(maxEdge, Math.round(width * scale))),
    height: Math.max(1, Math.min(maxEdge, Math.round(height * scale))),
  });

  if (input.hasAlpha) {
    // 带透明：只走 PNG 缩边长（至少不丢透明）。阶梯给得细，好让大图也能压进闸门。
    return [1, 0.85, 0.7, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2].map((scale) => ({
      format: "png" as const,
      ...fit(scale),
    }));
  }

  const out: SixhomeImageCandidate[] = [];
  // 不带透明：先换编码（原分辨率、逐档降画质）——PNG 换 JPEG 通常能瘦一个数量级。
  for (const quality of SIXHOME_JPEG_QUALITY_LADDER) {
    out.push({ format: "jpeg", ...fit(1), quality });
  }
  // 还是超限 → 逐档缩边长。
  for (const scale of [0.85, 0.7, 0.55, 0.4, 0.3]) {
    for (const quality of [SIXHOME_JPEG_QUALITY_LADDER[0], 90, 80, 70]) {
      out.push({ format: "jpeg", ...fit(scale), quality });
    }
  }
  return out;
}

/**
 * 按候选方案编码，产出第一个压进上限的字节。
 *
 * @returns null = 一个方案都没成功 → 调用方回落到「压不进去」的处理（提交前拦下）。
 */
export function encodeSixhomeImage(
  image: NativeImage,
  fileName: string,
  candidates: SixhomeImageCandidate[],
  maxBytes: number = SIXHOME_FILE_MAX_BYTES,
): { bytes: Buffer; fileName: string; contentType: string } | null {
  if (!candidates.length) return null;
  const stem = fileName.replace(/\.[^.]+$/, "") || "image";
  for (const candidate of candidates) {
    try {
      const size = image.getSize();
      const resized =
        candidate.width === size.width && candidate.height === size.height
          ? image
          : image.resize({ width: candidate.width, height: candidate.height, quality: "good" });
      const encoded = candidate.format === "jpeg" ? resized.toJPEG(candidate.quality ?? 90) : resized.toPNG();
      if (encoded.byteLength <= maxBytes) {
        return {
          bytes: encoded,
          fileName: candidate.format === "jpeg" ? `${stem}.jpg` : `${stem}.png`,
          contentType: candidate.format === "jpeg" ? "image/jpeg" : "image/png",
        };
      }
    } catch {
      /* 某个方案失败就试下一个 */
    }
  }
  return null;
}

/** 解码器（测试可注入假实现，避免依赖 electron 运行时）。 */
export type SixhomeImageLoader = (filePath: string) => NativeImage | null;

const defaultImageLoader: SixhomeImageLoader = (filePath) => {
  try {
    const image = nativeImage.createFromPath(filePath);
    return image && !image.isEmpty() ? image : null;
  } catch {
    return null;
  }
};

/** 读文件头（最多 26 字节）：够判 PNG 的透明通道与宽高，**不用把整张原图读进内存**。 */
export function readSixhomeFileHeader(filePath: string, length = PNG_HEADER_BYTES): Buffer {
  let fd = -1;
  try {
    fd = openSync(filePath, "r");
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, read);
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {
        /* best-effort */
      }
    }
  }
}

/** 压图结果。 */
export type SixhomePreparedImage = {
  bytes: Buffer;
  fileName: string;
  contentType: string;
  /** 是否重编码过（压小了 / 或边长超限被收窄）。 */
  compressed: boolean;
  /** 压完后是否落在上限内；false = 调用方必须在**提交前**拦下。 */
  fits: boolean;
  originalBytes: number;
};

/** 压图的输入：只要文件大小，不必交出整份字节。 */
export type SixhomeImagePrepInput = {
  /** 文件真实大小（字节）。 */
  size: number;
  /** 上限（默认 10MB）。 */
  maxBytes?: number;
  /** 解码器（测试可注入）。 */
  loadImage?: SixhomeImageLoader;
};

/**
 * 上传前准备参考图。
 *
 * **内存口径**（大图场景很关键）：原图**不整份读进 JS 内存**——
 *   - ≤maxBytes：要原样上传才读全量（≤10MB，可接受）；
 *   - >maxBytes：只读 26 字节头（判 PNG 透明/尺寸），压缩交给 nativeImage 从路径解码。
 * 这样 30 张大图时 JS 侧常驻的只有压缩件（~7MB/张），而不是「原图 + 压缩件 + multipart + ArrayBuffer」四份。
 *
 * 压不进去时**不静默放过**：fits=false 让调用方在提交前就报错——
 * 否则上游会先建任务、先扣积分、再失败。
 */
export function prepareSixhomeImageFile(
  filePath: string,
  input: SixhomeImagePrepInput,
): SixhomePreparedImage {
  const maxBytes = input.maxBytes ?? SIXHOME_FILE_MAX_BYTES;
  const loadImage = input.loadImage ?? defaultImageLoader;
  const fileName = filePath.split(/[\\/]/).pop() || "image.png";
  const base = {
    fileName,
    contentType: sixhomeImageContentType(fileName),
    compressed: false,
    fits: true,
    originalBytes: input.size,
  };

  if (input.size <= maxBytes) {
    // 没超重就原样上传（这才需要整份字节）；但边长超 6000px（线上规则）要收一下。
    const bytes = readFileSync(filePath);
    const dims = pngPixelSize(bytes.subarray(0, PNG_HEADER_BYTES));
    if (!dims || Math.max(dims.width, dims.height) <= SIXHOME_MAX_EDGE) {
      return { ...base, bytes };
    }
  }

  // 超限（或边长超限）：只用文件头判透明，压缩由 nativeImage 从路径解码。
  const header = readSixhomeFileHeader(filePath);
  const image = loadImage(filePath);
  if (!image) return { ...base, bytes: Buffer.alloc(0), fits: false };
  const size = image.getSize();
  const encoded = encodeSixhomeImage(
    image,
    fileName,
    planSixhomeImageCandidates({
      width: size.width,
      height: size.height,
      bytes: input.size,
      hasAlpha: pngHasAlpha(header),
    }),
    maxBytes,
  );
  if (!encoded) return { ...base, bytes: Buffer.alloc(0), fits: false };
  return { ...encoded, compressed: true, fits: true, originalBytes: input.size };
}

/** 文件大小（字节）；读不到返回 0。 */
export function sixhomeFileSize(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}
