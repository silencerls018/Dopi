import { describe, expect, it } from "vitest";
import { DEPTH_INFERNO_LUT_BYTES, fittedSquare, outputDimensions } from "./depthVideoOnnx";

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
});
