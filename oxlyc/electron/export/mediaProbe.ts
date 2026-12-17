import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

import { bundledMediaBinaryPath, commandExists, executablePathForRuntime, resolveFfmpegPath } from "./ffmpegPath";
import { ensureExecutable } from "./ensureExecutable";
import type { SplitAudioTrack } from '../video/videoAudioSplitContract';

export type MediaProbeMetadata = {
  kind: "image" | "video" | "audio" | "unknown";
  durationSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
  sampleRate?: number;
  channels?: number;
  frameCount?: number;
  frameCountEstimated?: boolean;
  bitRate?: number;
  bitDepth?: number;
  pixelFormat?: string;
  colorSpace?: string;
  colorTransfer?: string;
  colorPrimaries?: string;
  formatName?: string;
  videoStartTime?: number;
  audioTracks?: SplitAudioTrack[];
};

export type RunProbeProcess = (command: string, args: string[]) => Promise<{ code: number | null; stdout: string; stderr: string }>;

export class MediaProbeError extends Error {
  code: "missing_file" | "probe_failed" | "unsupported_media" | "invalid_probe_output";

  constructor(code: MediaProbeError["code"], message: string) {
    super(message);
    this.name = "MediaProbeError";
    this.code = code;
  }
}

type FfprobeStream = Record<string, unknown> & {
  codec_type?: unknown;
  codec_name?: unknown;
  width?: unknown;
  height?: unknown;
  avg_frame_rate?: unknown;
  r_frame_rate?: unknown;
  sample_rate?: unknown;
  channels?: unknown;
  nb_frames?: unknown;
  duration?: unknown;
  bit_rate?: unknown;
  bits_per_raw_sample?: unknown;
  pix_fmt?: unknown;
  color_space?: unknown;
  color_transfer?: unknown;
  color_primaries?: unknown;
};

type FfprobeOutput = {
  streams?: unknown;
  format?: unknown;
};

const IMAGE_LIKE_CODECS = new Set(["apng", "bmp", "gif", "jpeg", "jpg", "mjpeg", "png", "tiff", "webp"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finitePositiveNumber(value: unknown): number | undefined {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
}

function finitePositiveInteger(value: unknown): number | undefined {
  const numeric = finitePositiveNumber(value);
  return numeric !== undefined && Number.isInteger(numeric) ? numeric : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parseRational(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (trimmed.includes("/")) {
    const [numeratorRaw, denominatorRaw] = trimmed.split("/", 2);
    const numerator = Number(numeratorRaw);
    const denominator = Number(denominatorRaw);
    if (Number.isFinite(numerator) && Number.isFinite(denominator) && numerator > 0 && denominator > 0) {
      return numerator / denominator;
    }
    return undefined;
  }
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
}

// FFmpeg commonly stores a Matroska/WebM track's end time in DURATION instead
// of stream.duration. The container may include padding or a longer audio track.
function matroskaTrackDuration(format: unknown, stream?: FfprobeStream): number | undefined {
  if (!isRecord(format) || !stringValue(format.format_name)?.split(",").includes("matroska") || !isRecord(stream?.tags)) return undefined;
  const parts = stringValue(stream.tags.DURATION)?.match(/^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/);
  if (!parts) return undefined;
  const end = Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]);
  const container = finitePositiveNumber(format.duration);
  if (container !== undefined && end > container + 0.05) return undefined;
  return finitePositiveNumber(end - (finitePositiveNumber(stream.start_time) ?? 0));
}

function parseDuration(
  format: unknown,
  videoStream?: FfprobeStream,
  audioStream?: FfprobeStream,
  fps?: number,
): number | undefined {
  const streamDuration = finitePositiveNumber(videoStream?.duration);
  if (streamDuration !== undefined) return streamDuration;
  const exactFrameCount = finitePositiveInteger(videoStream?.nb_frames);
  if (exactFrameCount !== undefined && fps !== undefined) return exactFrameCount / fps;
  const trackDuration = matroskaTrackDuration(format, videoStream);
  if (trackDuration !== undefined) return trackDuration;
  if (isRecord(format)) {
    const duration = finitePositiveNumber(format.duration);
    if (duration !== undefined) return duration;
  }
  return finitePositiveNumber(audioStream?.duration);
}

function inferBitDepth(bitsPerRawSample: unknown, pixelFormat: string | undefined): number | undefined {
  const explicit = finitePositiveInteger(bitsPerRawSample);
  if (explicit !== undefined) return explicit;
  if (!pixelFormat) return undefined;
  const numbered = pixelFormat.match(/(?:p|gray|rgb|gbrp|yuva)(9|10|12|14|16)(?:le|be)?$/i);
  if (numbered) return Number(numbered[1]);
  if (/^(?:rgb48|rgba64|gray16)/i.test(pixelFormat)) return 16;
  return 8;
}

function isStillImage(videoStream: FfprobeStream | undefined, durationSeconds: number | undefined): boolean {
  if (!videoStream) return false;
  const codec = stringValue(videoStream.codec_name)?.toLowerCase();
  const nbFrames = finitePositiveInteger(videoStream.nb_frames);
  if (codec && IMAGE_LIKE_CODECS.has(codec) && (durationSeconds === undefined || durationSeconds <= 0.1 || nbFrames === 1)) {
    return true;
  }
  return durationSeconds === undefined && nbFrames === 1;
}

export function parseFfprobeJson(json: string): MediaProbeMetadata {
  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(json) as FfprobeOutput;
  } catch (error) {
    throw new MediaProbeError("invalid_probe_output", `Invalid ffprobe JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.streams)) {
    throw new MediaProbeError("invalid_probe_output", "ffprobe output must contain a streams array");
  }

  const streams = parsed.streams.filter(isRecord) as FfprobeStream[];
  if (streams.length === 0) {
    throw new MediaProbeError("unsupported_media", "ffprobe output did not contain media streams");
  }

  const videoStream = streams.find((stream) => stream.codec_type === "video");
  const audioStream = streams.find((stream) => stream.codec_type === "audio");
  if (!videoStream && !audioStream) {
    throw new MediaProbeError("unsupported_media", "ffprobe output did not contain audio or video streams");
  }

  const width = finitePositiveInteger(videoStream?.width);
  const height = finitePositiveInteger(videoStream?.height);
  const fps = parseRational(videoStream?.avg_frame_rate) ?? parseRational(videoStream?.r_frame_rate);
  const durationSeconds = parseDuration(parsed.format, videoStream, audioStream, fps);
  const videoCodec = stringValue(videoStream?.codec_name);
  const audioCodec = stringValue(audioStream?.codec_name);
  const sampleRate = finitePositiveInteger(audioStream?.sample_rate);
  const channels = finitePositiveInteger(audioStream?.channels);
  const exactFrameCount = finitePositiveInteger(videoStream?.nb_frames);
  const estimatedFrameCount = exactFrameCount === undefined && durationSeconds && fps
    ? Math.max(1, Math.round(durationSeconds * fps))
    : undefined;
  const pixelFormat = stringValue(videoStream?.pix_fmt);
  const bitDepth = inferBitDepth(videoStream?.bits_per_raw_sample, pixelFormat);
  const formatName = isRecord(parsed.format) ? stringValue(parsed.format.format_name) : undefined;
  const bitRate = finitePositiveNumber(videoStream?.bit_rate)
    ?? (isRecord(parsed.format) ? finitePositiveNumber(parsed.format.bit_rate) : undefined);
  const colorSpace = stringValue(videoStream?.color_space);
  const colorTransfer = stringValue(videoStream?.color_transfer);
  const colorPrimaries = stringValue(videoStream?.color_primaries);
  const hasAudio = audioStream !== undefined;
  const kind: MediaProbeMetadata["kind"] = videoStream
    ? isStillImage(videoStream, durationSeconds) && !hasAudio
      ? "image"
      : "video"
    : audioStream
      ? "audio"
      : "unknown";

  const metadata: MediaProbeMetadata = { kind, hasAudio };
  if (videoStream && Number.isFinite(Number(videoStream.start_time))) metadata.videoStartTime = Number(videoStream.start_time);
  if (hasAudio) metadata.audioTracks = streams.flatMap((stream, index) => {
    if (stream.codec_type !== 'audio') return [];
    const tags = isRecord(stream.tags) ? stream.tags : {};
    return [{
      index: Number.isInteger(stream.index) ? Number(stream.index) : index,
      codec: stringValue(stream.codec_name) || 'unknown',
      channels: finitePositiveInteger(stream.channels),
      sampleRate: finitePositiveInteger(stream.sample_rate),
      language: stringValue(tags.language), title: stringValue(tags.title),
      startTime: Number.isFinite(Number(stream.start_time)) ? Number(stream.start_time) : undefined,
      durationSeconds: finitePositiveNumber(stream.duration) ?? matroskaTrackDuration(parsed.format, stream),
    }];
  });
  if (durationSeconds !== undefined && kind !== "image") metadata.durationSeconds = durationSeconds;
  if (width !== undefined) metadata.width = width;
  if (height !== undefined) metadata.height = height;
  if (fps !== undefined && kind !== "image") metadata.fps = fps;
  if (videoCodec !== undefined) metadata.videoCodec = videoCodec;
  if (audioCodec !== undefined) metadata.audioCodec = audioCodec;
  if (sampleRate !== undefined) metadata.sampleRate = sampleRate;
  if (channels !== undefined) metadata.channels = channels;
  if (kind !== "image" && (exactFrameCount ?? estimatedFrameCount) !== undefined) {
    metadata.frameCount = exactFrameCount ?? estimatedFrameCount;
    if (exactFrameCount === undefined) metadata.frameCountEstimated = true;
  }
  if (bitRate !== undefined && kind !== "image") metadata.bitRate = bitRate;
  if (bitDepth !== undefined) metadata.bitDepth = bitDepth;
  if (pixelFormat !== undefined) metadata.pixelFormat = pixelFormat;
  if (colorSpace !== undefined) metadata.colorSpace = colorSpace;
  if (colorTransfer !== undefined) metadata.colorTransfer = colorTransfer;
  if (colorPrimaries !== undefined) metadata.colorPrimaries = colorPrimaries;
  if (formatName !== undefined) metadata.formatName = formatName;

  return metadata;
}

function siblingFfprobePath(ffmpegPath: string): string {
  if (!ffmpegPath || !path.isAbsolute(ffmpegPath)) return "";
  const executableName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  return path.join(path.dirname(executablePathForRuntime(ffmpegPath)), executableName);
}

function bundledFfprobePath(): string {
  // 打包随附的 ffprobe（@ffprobe-installer），让"双击即用"用户无需自装 ffprobe 即可探测音轨
  const installerPath = executablePathForRuntime(bundledMediaBinaryPath("ffprobe"));
  return commandExists(installerPath) ? installerPath : "";
}

function resolveFfprobePath(explicitFfprobePath?: string, explicitFfmpegPath?: string): string {
  if (typeof explicitFfprobePath === "string" && explicitFfprobePath.trim()) return explicitFfprobePath.trim();
  const envProbePath = String(process.env.OXLYC_FFPROBE_PATH || "").trim();
  if (envProbePath) return envProbePath;

  const bundled = bundledFfprobePath();
  if (bundled) return bundled;

  const ffmpegPath = resolveFfmpegPath(explicitFfmpegPath);
  const sibling = siblingFfprobePath(ffmpegPath);
  if (sibling && commandExists(sibling)) return sibling;

  const executableName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  return commandExists(executableName) ? executableName : "";
}

function defaultRunProcess(command: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    ensureExecutable(command);
    const child = spawn(command, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export async function probeMediaMetadata(
  inputPath: string,
  options: { ffprobePath?: string; ffmpegPath?: string; runProcess?: RunProbeProcess } = {},
): Promise<MediaProbeMetadata> {
  const absoluteInputPath = path.resolve(inputPath);
  if (!fs.existsSync(absoluteInputPath) || !fs.statSync(absoluteInputPath).isFile()) {
    throw new MediaProbeError("missing_file", `Media file does not exist: ${absoluteInputPath}`);
  }

  const ffprobePath = resolveFfprobePath(options.ffprobePath, options.ffmpegPath);
  if (!ffprobePath) {
    throw new MediaProbeError("probe_failed", "ffprobe executable could not be resolved");
  }

  const args = ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absoluteInputPath];
  const runProcess = options.runProcess || defaultRunProcess;
  let result: Awaited<ReturnType<RunProbeProcess>>;
  try {
    result = await runProcess(ffprobePath, args);
  } catch (error) {
    throw new MediaProbeError("probe_failed", `ffprobe failed to start: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (result.code !== 0) {
    const detail = result.stderr.trim() || `ffprobe exited with code ${result.code}`;
    throw new MediaProbeError("probe_failed", detail);
  }

  return parseFfprobeJson(result.stdout);
}
