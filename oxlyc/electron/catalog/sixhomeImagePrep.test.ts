// 6home 参考图**上传前压图**的单测（纯逻辑，不碰网络、不碰 electron 运行时）。
//
// 这块逻辑直接决定「会不会白烧积分」：超 10MB 的图如果原样发上去，上游会先建任务、先扣积分、再失败
//（真机任务 15762 / 15763 的失败原因就是 "File too large (19MB). Max: 10MB"）。
// 所以压图必须在**提交前**发生，压不进去也必须在提交前拦下——这两条都在这里钉死。
//
// 用例跑在**真实临时文件**上：压图入口只收「文件大小 + 路径」，大图的原图字节**不进 JS 内存**，
// 这正是这里要守住的行为（改动请保持这个形状）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  encodeSixhomeImage,
  planSixhomeImageCandidates,
  pngHasAlpha,
  pngPixelSize,
  prepareSixhomeImageFile,
  readSixhomeFileHeader,
  sixhomeFileSize,
  sixhomeImageContentType,
  type SixhomeImageCandidate,
} from "./sixhomeImagePrep";
import { SIXHOME_FILE_MAX_BYTES, SIXHOME_MAX_EDGE } from "./sixhomeContract";

let workDir = "";

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-sixhome-img-"));
});

afterEach(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

/** 造一个带真 PNG 头的文件（IHDR 宽高 + color type），后面补齐到目标大小。 */
const writeFakePng = (name: string, width: number, height: number, size: number, alpha = false): string => {
  const buf = Buffer.alloc(size, 0);
  buf.writeUInt32BE(0x89504e47, 0);
  buf.writeUInt32BE(0x0d0a1a0a, 4);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "latin1");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = alpha ? 6 : 2; // color type：6=RGBA / 2=RGB
  const file = path.join(workDir, name);
  fs.writeFileSync(file, buf);
  return file;
};

/** 假 NativeImage：编码体积按「像素数 × 系数」算，可控地造出「压得进 / 压不进」。 */
type FakeImage = {
  getSize: () => { width: number; height: number };
  resize: (options: { width: number; height: number }) => FakeImage;
  toJPEG: (quality: number) => Buffer;
  toPNG: () => Buffer;
};

const fakeImage = (width: number, height: number, opts?: { pngRatio?: number; jpegRatio?: number }): FakeImage => {
  const pngRatio = opts?.pngRatio ?? 1;
  const jpegRatio = opts?.jpegRatio ?? 0.1;
  const make = (w: number, h: number): FakeImage => ({
    getSize: () => ({ width: w, height: h }),
    resize: (options) => make(options.width, options.height),
    toJPEG: (quality: number) => Buffer.alloc(Math.max(1, Math.round(w * h * jpegRatio * (quality / 100)))),
    toPNG: () => Buffer.alloc(Math.max(1, Math.round(w * h * pngRatio))),
  });
  return make(width, height);
};

describe("PNG 头解析（不解码整张图就能判透明与尺寸）", () => {
  it("color type 6/4 = 带透明；2 = 不带；非 PNG = 不带", () => {
    const withAlpha = writeFakePng("alpha.png", 100, 100, 64, true);
    const withoutAlpha = writeFakePng("plain.png", 100, 100, 64, false);
    expect(pngHasAlpha(readSixhomeFileHeader(withAlpha))).toBe(true);
    expect(pngHasAlpha(readSixhomeFileHeader(withoutAlpha))).toBe(false);
    expect(pngHasAlpha(Buffer.from("not-a-png-at-all"))).toBe(false);
  });

  it("IHDR 的宽高直接读出来", () => {
    const file = writeFakePng("size.png", 5504, 3072, 64);
    expect(pngPixelSize(readSixhomeFileHeader(file))).toEqual({ width: 5504, height: 3072 });
    expect(pngPixelSize(Buffer.from("not-a-png-at-all"))).toBeNull();
  });

  it("文件头只读前 26 字节（不整份读进内存）", () => {
    const file = writeFakePng("big.png", 5504, 3072, 19 * 1024 * 1024);
    expect(readSixhomeFileHeader(file).byteLength).toBe(26);
  });

  it("文件大小读出来", () => {
    const file = writeFakePng("s.png", 10, 10, 1234);
    expect(sixhomeFileSize(file)).toBe(1234);
    expect(sixhomeFileSize(path.join(workDir, "不存在.png"))).toBe(0);
  });
});

describe("候选方案阶梯（先保画质，再降分辨率）", () => {
  it("带透明 → 只出 PNG（转 JPEG 会让透明区变黑底）", () => {
    const candidates = planSixhomeImageCandidates({
      width: 5504,
      height: 3072,
      bytes: 19 * 1024 * 1024,
      hasAlpha: true,
    });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.format === "png")).toBe(true);
  });

  it("不带透明 → 先 JPEG 换编码（原分辨率、最高画质档起）", () => {
    const candidates = planSixhomeImageCandidates({
      width: 5504,
      height: 3072,
      bytes: 19 * 1024 * 1024,
      hasAlpha: false,
    });
    expect(candidates[0]).toMatchObject({ format: "jpeg", width: 5504, height: 3072, quality: 100 });
  });

  it("画质档从高往低排（贴着 10MB 闸门保真，不往死里压）", () => {
    const candidates = planSixhomeImageCandidates({
      width: 5504,
      height: 3072,
      bytes: 19 * 1024 * 1024,
      hasAlpha: false,
    });
    // 原分辨率那一档：画质从 100 往下递减（编码器挑第一个压进 10MB 的）。
    const firstTier = candidates.filter((c) => c.width === 5504 && c.height === 3072).map((c) => c.quality ?? 0);
    expect(firstTier).toEqual([100, 98, 95, 90, 85, 80, 72, 64]);
  });

  it("边长一律夹在 6000px 以内（线上规则）", () => {
    const candidates = planSixhomeImageCandidates({
      width: 8000,
      height: 4000,
      bytes: 20 * 1024 * 1024,
      hasAlpha: false,
    });
    expect(candidates.every((c) => c.width <= SIXHOME_MAX_EDGE && c.height <= SIXHOME_MAX_EDGE)).toBe(true);
  });

  it("宽高为 0（读不出尺寸）→ 不给方案", () => {
    expect(planSixhomeImageCandidates({ width: 0, height: 0, bytes: 1, hasAlpha: false })).toEqual([]);
  });
});

describe("编码：挑第一个压进上限的方案", () => {
  const candidates: SixhomeImageCandidate[] = [
    { format: "jpeg", width: 100, height: 100, quality: 95 },
    { format: "jpeg", width: 50, height: 50, quality: 80 },
  ];

  it("第一个方案就够小 → 用它，文件名换成 .jpg", () => {
    const out = encodeSixhomeImage(fakeImage(100, 100, { jpegRatio: 0.01 }) as never, "角色.png", candidates, 1024);
    expect(out).toBeTruthy();
    expect(out?.fileName).toBe("角色.jpg");
    expect(out?.contentType).toBe("image/jpeg");
    expect(out?.bytes.byteLength).toBeLessThanOrEqual(1024);
  });

  it("第一个方案太大 → 顺延到下一个方案", () => {
    const out = encodeSixhomeImage(fakeImage(100, 100, { jpegRatio: 0.5 }) as never, "a.png", candidates, 1024);
    expect(out).toBeTruthy();
    expect(out?.fileName).toBe("a.jpg");
    expect(out?.bytes.byteLength).toBeLessThanOrEqual(1024);
  });

  it("一个方案都不够小 → 返回 null（调用方必须在提交前拦下）", () => {
    const out = encodeSixhomeImage(fakeImage(100, 100, { jpegRatio: 5 }) as never, "a.png", candidates, 1024);
    expect(out).toBeNull();
  });
});

describe("上传前准备参考图", () => {
  it("没超限 → 原样放行，不重新编码", () => {
    const file = writeFakePng("角色.png", 1200, 800, 100 * 1024);
    const out = prepareSixhomeImageFile(file, {
      size: sixhomeFileSize(file),
      loadImage: () => {
        throw new Error("不该被解码");
      },
    });
    expect(out.compressed).toBe(false);
    expect(out.fits).toBe(true);
    expect(out.bytes.byteLength).toBe(100 * 1024);
    expect(out.originalBytes).toBe(100 * 1024);
  });

  it("超限 → 压到上限以内，标记 compressed", () => {
    const file = writeFakePng("伊莱.png", 5504, 3072, 19 * 1024 * 1024);
    const out = prepareSixhomeImageFile(file, {
      size: sixhomeFileSize(file),
      loadImage: () => fakeImage(5504, 3072, { jpegRatio: 0.02 }) as never,
    });
    expect(out.fits).toBe(true);
    expect(out.compressed).toBe(true);
    expect(out.bytes.byteLength).toBeLessThanOrEqual(SIXHOME_FILE_MAX_BYTES);
    expect(out.originalBytes).toBe(19 * 1024 * 1024);
  });

  it("压不进去 → fits=false（调用方据此在提交前报错，不建任务不烧积分）", () => {
    const file = writeFakePng("伊莱.png", 5504, 3072, 19 * 1024 * 1024);
    const out = prepareSixhomeImageFile(file, {
      size: sixhomeFileSize(file),
      // 系数调到「连最小那档缩边长 + 最低画质都还是超」，模拟压不进去。
      loadImage: () => fakeImage(5504, 3072, { jpegRatio: 50 }) as never,
    });
    expect(out.fits).toBe(false);
    expect(out.compressed).toBe(false);
  });

  it("解码不出来（格式不支持）→ fits=false，不静默放过", () => {
    const file = writeFakePng("x.png", 5504, 3072, 19 * 1024 * 1024);
    const out = prepareSixhomeImageFile(file, { size: sixhomeFileSize(file), loadImage: () => null });
    expect(out.fits).toBe(false);
  });

  it("边长超过 6000px（哪怕不重）→ 也要收窄后重编码", () => {
    const file = writeFakePng("超宽.png", 8000, 4000, 100 * 1024);
    const out = prepareSixhomeImageFile(file, {
      size: sixhomeFileSize(file),
      loadImage: () => fakeImage(8000, 4000, { pngRatio: 0.001 }) as never,
    });
    expect(out.compressed).toBe(true);
    expect(out.fits).toBe(true);
  });

  it("超限时**不把原图读进 JS 内存**（原图字节留在磁盘上，只有压缩件在内存里）", () => {
    const file = writeFakePng("大图.png", 5504, 3072, 19 * 1024 * 1024);
    const out = prepareSixhomeImageFile(file, {
      size: sixhomeFileSize(file),
      loadImage: () => fakeImage(5504, 3072, { jpegRatio: 0.02 }) as never,
    });
    // 发出去的是压缩件（几 MB），不是原图（19MB）
    expect(out.bytes.byteLength).toBeLessThan(SIXHOME_FILE_MAX_BYTES);
    expect(out.originalBytes).toBe(19 * 1024 * 1024);
  });
});

describe("content-type 跟着扩展名走", () => {
  it("png / jpg / 其它", () => {
    expect(sixhomeImageContentType("a.png")).toBe("image/png");
    expect(sixhomeImageContentType("a.JPG")).toBe("image/jpeg");
    expect(sixhomeImageContentType("a.webp")).toBe("image/webp");
    expect(sixhomeImageContentType("a.bin")).toBe("image/jpeg");
  });
});
