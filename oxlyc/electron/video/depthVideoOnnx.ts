import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createDepthInferencePacer, lowerDepthProcessPriority } from "./depthVideoScheduling";

const INFER_LENGTH = 32;
const OVERLAP = 10;
const FRAME_STEP = INFER_LENGTH - OVERLAP;
const KEYFRAMES = [0, 12, 24, 25, 26, 27, 28, 29, 30, 31] as const;
const INTERPOLATION_LENGTH = 8;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;
const INFERNO_LUT = Buffer.from(
  "AAADAAAEAAAGAQAHAQEJAQELAgEOAgIQAwISBAMUBAMWBQQYBgQbBwUdCAYfCQYhCgcjCwcmDQgoDggqDwktEAkvEgoyEwo0FAs2Fgs5Fws7GQs+GgtAHAxDHQxFHwxHIAxKIgtMJAtOJgtQJwtSKQtUKwpWLQpYLgpaMApcMgldNAlfNQlgNwlhOQliOwlkPAllPglmQAlmQQlnQwpoRQppRgppSAtqSgtqSwxrTQxrTw1sUA1sUg5sUw5tVQ9tVw9tWBBtWhFtWxFuXRJuXxJuYBNuYhRuYxRuZRVuZhVuaBZuahduaxdubRhubhhucBluchltcxptdRttdhtteBxtehxtex1sfR1sfh5sgB9rgR9rgyBrhSBqhiFqiCFqiSJpiyJpjSNpjiRokCRokSVnkyVnlSZmliZmmCdlmShkmyhknCljniljoCpioSthoythpCxgpixfpy1fqS5eqy5drC9crjBbrzFbsTFasjJZtDNYtTNXtzRWuDVWujZVuzdUvTdTvjhSvzlRwTpQwjtPxDxOxT1Nxz5MyD5LyT9Ky0BJzEFIzUJHz0RG0EVE0UZD0kdC1EhB1UlA1ko/10s+2U092k4720863FA53VI43lM331Q24FY04lcz41gy5Fox5Vsw5lwu5l4t518s6GEr6WIq6mQo62Un7Gcm7Wgl7Woj7mwi720h8G8f8HAe8XId8nQc8nUa83cZ83kY9HoW9XwV9X4U9oAS9oER94MQ94UO+IcN+IgM+IoL+YwJ+Y4I+ZAI+pEH+pMG+pUG+pcG+5kG+5sG+50G+54H+6AH+6II+6QK+6YL+6gN+6oO+6wQ+64S+7AU+7EW+7MY+7Ua+7cc+7ke+rsh+r0j+r8l+sEo+cMq+cUs+ccv+Mkx+Ms0+M03988699E89tM/9tVC9ddF9dlI9NtL9NxP895S8+BW8+JZ8uRd8uZg8ehk8elo8ets8e1w8e508fB58fJ98vOB8vSF8/aJ9PeN9fiR9vqV9/uZ+fyd+v2g/P6k",
  "base64",
);
export const DEPTH_INFERNO_LUT_BYTES = INFERNO_LUT.length;

export type OnnxDepthSettings = {
  inputSize: 392 | 518 | 700;
  maxResolution: number;
  targetFps: number;
  polarity: "near-white" | "near-black";
  preserveAudio: boolean;
  colorMap: "grayscale" | "inferno";
};

export type OnnxDepthInput = {
  sourcePath: string;
  outputPath: string;
  depthScratchPath: string;
  ffmpegPath: string;
  width: number;
  height: number;
  sourceFps: number;
  modelDirectory: string;
  runtimeModulePath: string;
  settings: OnnxDepthSettings;
};

type OrtTensor = { data: Float32Array };
type OrtSession = {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
  release(): Promise<void>;
};
type OrtRuntime = {
  Tensor: new (type: "float32", data: Float32Array, dimensions: number[]) => unknown;
  InferenceSession: {
    create(modelPath: string, options: Record<string, unknown>): Promise<OrtSession>;
  };
};

function modelFileName(size: number): string {
  return `vda-small-fp16-${size}.onnx`;
}

function loadRuntime(modulePath: string): OrtRuntime {
  const runtimeEntry = path.join(modulePath, "package.json");
  if (!fs.existsSync(runtimeEntry)) throw new Error("深度视频工具包缺少 ONNX Runtime");
  try {
    return createRequire(__filename)(modulePath) as OrtRuntime;
  } catch (error) {
    throw new Error(`ONNX Runtime 加载失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

async function createSession(input: OnnxDepthInput): Promise<{ runtime: OrtRuntime; session: OrtSession }> {
  if (process.platform !== "win32") throw new Error("轻量深度视频目前需要 Windows 10/11 与 DirectX 12 显卡");
  const modelPath = path.join(input.modelDirectory, modelFileName(input.settings.inputSize));
  const weightsPath = path.join(input.modelDirectory, "vda-small-fp16.weights");
  if (!fs.existsSync(modelPath) || !fs.existsSync(weightsPath)) throw new Error("深度视频工具包缺少 VDA Small FP16 模型");
  const runtime = loadRuntime(input.runtimeModulePath);
  try {
    const session = await runtime.InferenceSession.create(modelPath, {
      executionProviders: ["dml"],
      enableMemPattern: false,
      executionMode: "sequential",
      // ORT's optimized DirectML graph for this 32-frame model can hang the
      // display driver on a GTX 1060. The unoptimized graph still runs on DirectML.
      graphOptimizationLevel: "disabled",
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    });
    return { runtime, session };
  } catch (error) {
    throw new Error(`DirectML 深度模型启动失败，请更新显卡驱动：${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export function fittedSquare(width: number, height: number, size: number): { contentWidth: number; contentHeight: number; x: number; y: number } {
  const even = (value: number) => Math.max(2, Math.min(size, Math.round(value / 2) * 2));
  const contentWidth = width >= height ? size : even(size * width / height);
  const contentHeight = width >= height ? even(size * height / width) : size;
  return {
    contentWidth,
    contentHeight,
    x: Math.floor((size - contentWidth) / 2),
    y: Math.floor((size - contentHeight) / 2),
  };
}

export function outputDimensions(width: number, height: number, maxResolution: number): { width: number; height: number } {
  const scale = Math.min(1, maxResolution / Math.max(width, height));
  const even = (value: number) => Math.max(2, Math.round(value * scale / 2) * 2);
  return { width: even(width), height: even(height) };
}

async function* decodeFrames(input: OnnxDepthInput): AsyncGenerator<Buffer> {
  const size = input.settings.inputSize;
  const fitted = fittedSquare(input.width, input.height, size);
  const fps = input.settings.targetFps > 0 ? input.settings.targetFps : input.sourceFps;
  const filter = [
    `fps=${fps}`,
    `scale=${fitted.contentWidth}:${fitted.contentHeight}:flags=bicubic`,
    `pad=${size}:${size}:${fitted.x}:${fitted.y}:black`,
  ].join(",");
  const child = spawn(input.ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-threads", "2", "-filter_threads", "1", "-i", input.sourcePath,
    "-an", "-sn", "-vf", filter, "-threads", "2", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  lowerDepthProcessPriority(child.pid);
  const closePromise = once(child, "close") as Promise<[number | null]>;
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-16_384); });
  const frameBytes = size * size * 3;
  let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for await (const chunk of child.stdout) {
    pending = pending.length ? Buffer.concat([pending, chunk as Buffer]) : chunk as Buffer;
    while (pending.length >= frameBytes) {
      yield pending.subarray(0, frameBytes);
      pending = pending.subarray(frameBytes);
    }
  }
  const [code] = await closePromise;
  if (code !== 0) throw new Error(`视频解码失败（${code}）：${stderr.trim()}`);
  if (pending.length) throw new Error("视频解码得到不完整帧，源文件可能已损坏");
}

function normalizeRgb(frame: Buffer, size: number): Float32Array {
  const pixels = size * size;
  const result = new Float32Array(pixels * 3);
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const source = pixel * 3;
    result[pixel] = (frame[source] / 255 - MEAN[0]) / STD[0];
    result[pixels + pixel] = (frame[source + 1] / 255 - MEAN[1]) / STD[1];
    result[pixels * 2 + pixel] = (frame[source + 2] / 255 - MEAN[2]) / STD[2];
  }
  return result;
}

async function inferWindow(runtime: OrtRuntime, session: OrtSession, frames: Float32Array[], size: number): Promise<Float32Array[]> {
  const frameValues = size * size * 3;
  const input = new Float32Array(INFER_LENGTH * frameValues);
  frames.forEach((frame, index) => input.set(frame, index * frameValues));
  const output = await session.run({ frames: new runtime.Tensor("float32", input, [1, INFER_LENGTH, 3, size, size]) });
  const depth = output.depth.data as Float32Array;
  const pixels = size * size;
  return Array.from({ length: INFER_LENGTH }, (_, index) => depth.slice(index * pixels, (index + 1) * pixels));
}

export function scaleAndShift(prediction: Float32Array[], target: Float32Array[]): [number, number] {
  let a00 = 0;
  let a01 = 0;
  let b0 = 0;
  let b1 = 0;
  let count = 0;
  for (let frame = 0; frame < prediction.length; frame += 1) {
    const predicted = prediction[frame];
    const expected = target[frame];
    for (let index = 0; index < predicted.length; index += 1) {
      const p = predicted[index];
      const t = expected[index];
      a00 += p * p;
      a01 += p;
      b0 += p * t;
      b1 += t;
      count += 1;
    }
  }
  const determinant = a00 * count - a01 * a01;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-8) return [1, 0];
  const scale = (count * b0 - a01 * b1) / determinant;
  const shift = (-a01 * b0 + a00 * b1) / determinant;
  // A flat reference window has no depth scale to carry forward.
  return Number.isFinite(scale) && scale > 0 && Number.isFinite(shift) ? [scale, shift] : [1, 0];
}

function transformed(frame: Float32Array, scale: number, shift: number): Float32Array {
  const result = new Float32Array(frame.length);
  for (let index = 0; index < frame.length; index += 1) result[index] = Math.max(0, frame[index] * scale + shift);
  return result;
}

class AlignedDepthWriter {
  private readonly stream: fs.WriteStream;
  private held: Float32Array[] = [];
  private reference: Float32Array[] = [];

  constructor(file: string) {
    this.stream = fs.createWriteStream(file);
  }

  private async write(frame: Float32Array): Promise<void> {
    if (!this.stream.write(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength))) await once(this.stream, "drain");
  }

  async append(window: Float32Array[], first: boolean): Promise<void> {
    if (first) {
      this.reference = [window[0].slice(), window[12].slice()];
      for (const frame of window.slice(0, -INTERPOLATION_LENGTH)) await this.write(frame);
      this.held = window.slice(-INTERPOLATION_LENGTH).map((frame) => frame.slice());
      return;
    }
    const [scale, shift] = scaleAndShift(window.slice(0, 2), this.reference);
    const adjusted = window.map((frame, index) => index < 2 ? frame : transformed(frame, scale, shift));
    for (let index = 0; index < INTERPOLATION_LENGTH; index += 1) {
      const weight = index / (INTERPOLATION_LENGTH - 1);
      const previous = this.held[index];
      const next = adjusted[index + 2];
      const blended = new Float32Array(previous.length);
      for (let pixel = 0; pixel < previous.length; pixel += 1) blended[pixel] = previous[pixel] * (1 - weight) + next[pixel] * weight;
      await this.write(blended);
    }
    for (const frame of adjusted.slice(10, -INTERPOLATION_LENGTH)) await this.write(frame);
    this.held = adjusted.slice(-INTERPOLATION_LENGTH).map((frame) => frame.slice());
    this.reference = [this.reference[0], adjusted[12].slice()];
  }

  async finish(): Promise<void> {
    for (const frame of this.held) await this.write(frame);
    const closePromise = once(this.stream, "close");
    this.stream.end();
    await closePromise;
  }
}

export class DepthSignalError extends Error {
  readonly code = "DEPTH_NO_SIGNAL";
}

export function scanDepthRange(file: string, frameCount: number, size: number, fitted: ReturnType<typeof fittedSquare>): [number, number] {
  const pixels = size * size;
  const bytes = pixels * 4;
  const source = Buffer.allocUnsafe(bytes);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let spatialVariation = false;
  const handle = fs.openSync(file, "r");
  try {
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      if (fs.readSync(handle, source, 0, bytes, frameIndex * bytes) !== bytes) throw new Error("深度缓存帧不完整");
      const values = new Float32Array(source.buffer, source.byteOffset, pixels);
      let frameMin = Number.POSITIVE_INFINITY;
      let frameMax = Number.NEGATIVE_INFINITY;
      for (let y = fitted.y; y < fitted.y + fitted.contentHeight; y += 1) {
        const row = y * size + fitted.x;
        for (let i = row; i < row + fitted.contentWidth; i += 1) {
          const value = values[i];
          if (!Number.isFinite(value)) throw new DepthSignalError("深度模型输出了无效数值，无法生成深度视频。");
          if (value < frameMin) frameMin = value;
          if (value > frameMax) frameMax = value;
        }
      }
      min = Math.min(min, frameMin);
      max = Math.max(max, frameMax);
      if (frameMax > frameMin) spatialVariation = true;
    }
  } finally {
    fs.closeSync(handle);
  }
  if (!spatialVariation) throw new DepthSignalError("整段视频的深度输出均为平面，模型未产生可用的空间深度。");
  return [min, max];
}

async function encodeDepth(input: OnnxDepthInput, frameCount: number): Promise<void> {
  const size = input.settings.inputSize;
  const pixels = size * size;
  const fitted = fittedSquare(input.width, input.height, size);
  const output = outputDimensions(input.width, input.height, input.settings.maxResolution);
  const [min, max] = scanDepthRange(input.depthScratchPath, frameCount, size, fitted);
  const range = max - min;
  const fps = input.settings.targetFps > 0 ? input.settings.targetFps : input.sourceFps;
  const audioArgs = input.settings.preserveAudio
    ? ["-i", input.sourcePath, "-map", "0:v:0", "-map", "1:a?", "-c:a", "aac", "-shortest"]
    : ["-an"];
  const child = spawn(input.ffmpegPath, [
    "-y", "-hide_banner", "-loglevel", "error", "-threads", "2", "-filter_threads", "1",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${size}x${size}`, "-r", String(fps), "-i", "pipe:0",
    ...audioArgs,
    "-frames:v", String(frameCount),
    "-vf", `crop=${fitted.contentWidth}:${fitted.contentHeight}:${fitted.x}:${fitted.y},scale=${output.width}:${output.height}:flags=bicubic`,
    "-c:v", "libx264", "-threads", "2", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", input.outputPath,
  ], { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
  lowerDepthProcessPriority(child.pid);
  const closePromise = once(child, "close") as Promise<[number | null]>;
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-16_384); });
  const handle = fs.openSync(input.depthScratchPath, "r");
  const depthBytes = pixels * 4;
  const source = Buffer.allocUnsafe(depthBytes);
  const rgb = Buffer.allocUnsafe(pixels * 3);
  try {
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      const read = fs.readSync(handle, source, 0, depthBytes, frameIndex * depthBytes);
      if (read !== depthBytes) throw new Error("深度缓存帧不完整");
      const depth = new Float32Array(source.buffer, source.byteOffset, pixels);
      for (let pixel = 0; pixel < pixels; pixel += 1) {
        let colorIndex = Math.max(0, Math.min(255, Math.round((depth[pixel] - min) / range * 255)));
        if (input.settings.colorMap === "grayscale" && input.settings.polarity === "near-black") colorIndex = 255 - colorIndex;
        const outputIndex = pixel * 3;
        if (input.settings.colorMap === "inferno") {
          rgb[outputIndex] = INFERNO_LUT[colorIndex * 3];
          rgb[outputIndex + 1] = INFERNO_LUT[colorIndex * 3 + 1];
          rgb[outputIndex + 2] = INFERNO_LUT[colorIndex * 3 + 2];
        } else {
          rgb[outputIndex] = colorIndex;
          rgb[outputIndex + 1] = colorIndex;
          rgb[outputIndex + 2] = colorIndex;
        }
      }
      if (!child.stdin.write(rgb)) await once(child.stdin, "drain");
    }
  } finally {
    fs.closeSync(handle);
    child.stdin.end();
  }
  const [code] = await closePromise;
  if (code !== 0) throw new Error(`深度视频编码失败（${code}）：${stderr.trim()}`);
}

export async function runOnnxDepthVideo(input: OnnxDepthInput): Promise<void> {
  const size = input.settings.inputSize;
  const { runtime, session } = await createSession(input);
  const writer = new AlignedDepthWriter(input.depthScratchPath);
  let firstFrames: Float32Array[] = [];
  let nextFrames: Float32Array[] = [];
  let previousWindow: Float32Array[] | null = null;
  let lastFrame: Float32Array | null = null;
  let frameCount = 0;
  let windows = 0;
  const paceInference = createDepthInferencePacer();

  const processWindow = async (frames: Float32Array[]) => {
    const depth = await paceInference(() => inferWindow(runtime, session, frames, size));
    await writer.append(depth, windows === 0);
    previousWindow = frames;
    windows += 1;
  };

  try {
    for await (const rgb of decodeFrames(input)) {
      const normalized = normalizeRgb(rgb, size);
      lastFrame = normalized;
      frameCount += 1;
      if (!previousWindow) {
        firstFrames.push(normalized);
        if (firstFrames.length === INFER_LENGTH) {
          await processWindow(firstFrames);
          firstFrames = [];
        }
      } else {
        nextFrames.push(normalized);
        if (nextFrames.length === FRAME_STEP) {
          await processWindow([...KEYFRAMES.map((index) => previousWindow![index]), ...nextFrames]);
          nextFrames = [];
        }
      }
    }
    if (!lastFrame || frameCount === 0) throw new Error("源视频中没有可解码画面");
    if (!previousWindow) {
      while (firstFrames.length < INFER_LENGTH) firstFrames.push(lastFrame);
      await processWindow(firstFrames);
    }
    const targetWindows = Math.ceil(frameCount / FRAME_STEP);
    while (windows < targetWindows) {
      while (nextFrames.length < FRAME_STEP) nextFrames.push(lastFrame);
      await processWindow([...KEYFRAMES.map((index) => previousWindow![index]), ...nextFrames]);
      nextFrames = [];
    }
    await writer.finish();
    await encodeDepth(input, frameCount);
  } finally {
    await session.release();
  }
}
