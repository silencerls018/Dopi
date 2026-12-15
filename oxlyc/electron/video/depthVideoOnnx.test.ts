import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEPTH_INFERNO_LUT_BYTES, DepthSignalError, fittedSquare, outputDimensions, scaleAndShift, scanDepthRange } from "./depthVideoOnnx";

describe("depthVideoOnnx", () => {
  it("preserves landscape and portrait aspect ratios inside the square model input", () => {
    expect(fittedSquare(1920, 1080, 518)).toEqual({ contentWidth: 518, contentHeight: 292, x: 0, y: 113 });
    expect(fittedSquare(1080, 1920, 518)).toEqual({ contentWidth: 292, contentHeight: 518, x: 113, y: 0 });
  });

  it("caps output size without changing aspect ratio", () => {
    expect(outputDimensions(3840, 2160, 1280)).toEqual({ width: 1280, height: 720 });
    expect(outputDimensions(640, 360, 1280)).toEqual({ width: 640, height: 360 });
  });

  it("ships the complete official 256-entry Inferno lookup table", () => {
    expect(DEPTH_INFERNO_LUT_BYTES).toBe(256 * 3);
  });

  it("requires finite spatial depth in actual frames and ignores padding", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "dopi-depth-range-"));
    const file = path.join(folder, "scratch.f32");
    const fitted = fittedSquare(4, 2, 4);
    const frame = (v: number) => Float32Array.of(98, 7, 9, 5, v, v, v, v, v, v, v, v, 100, 30, 0, 200);
    const write = (...frames: Float32Array[]) => fs.writeFileSync(file, Buffer.concat(frames.map(values => Buffer.from(values.buffer))));
    try {
      const last = frame(3);
      last[7] = 5;
      write(frame(0), frame(3), last);
      expect(() => scanDepthRange(file, 2, 4, fitted)).toThrow(DepthSignalError);
      expect(scanDepthRange(file, 3, 4, fitted)).toEqual([0, 5]);
      last[4] = NaN;
      write(last);
      expect(() => scanDepthRange(file, 1, 4, fitted)).toThrow(DepthSignalError);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("retains the next window's depth when the opening reference is flat", () => {
    expect(scaleAndShift([Float32Array.of(1, 2, 3)], [Float32Array.of(0, 0, 0)])).toEqual([1, 0]);
    expect(scaleAndShift([Float32Array.of(1, 2, 3)], [Float32Array.of(5, 7, 9)])).toEqual([2, 3]);
  });
});
