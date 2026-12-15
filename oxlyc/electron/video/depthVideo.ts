import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { resolveVideoLocalPath } from "./extractVideoFrame";
import { resolveFfmpegPath } from "../export/ffmpegPath";
import { probeMediaMetadata } from "../export/mediaProbe";
import { moveAssetFile } from "../assets/projectAssetStore";
import type { OnnxDepthInput } from "./depthVideoOnnx";
import { createDepthJobQueue } from "./depthVideoScheduling";
import { runDepthWorkerProcess } from "./depthWorkerProcess";

type ModelId = "vda-small";
type Payload = {
  projectId: string;
  ownerNodeId?: string;
  sourceUrl: string;
  settings: {
    model: ModelId;
    inputSize: number;
    maxResolution: number;
    targetFps: number;
    precision: "fp16";
    polarity: "near-white" | "near-black";
    normalization: "global" | "per-frame";
    preserveAudio: boolean;
    colorMap: "grayscale" | "inferno";
  };
};

function supportedInputSize(value: number): 392 | 518 | 700 {
  if (value === 392 || value === 518 || value === 700) return value;
  return 392;
}

function allowedNumber(value: number, allowed: readonly number[], fallback: number): number {
  return allowed.includes(value) ? value : fallback;
}

function installedToolPaths(root: string): { runtimeModulePath: string; modelDirectory: string } | null {
  const runtimeModulePath = path.join(root, "node_modules", "onnxruntime-node");
  const modelDirectory = path.join(root, "models");
  const required = [
    path.join(runtimeModulePath, "package.json"),
    ...[392, 518, 700].map((size) => path.join(modelDirectory, `vda-small-fp16-${size}.onnx`)),
    path.join(modelDirectory, "vda-small-fp16.weights"),
  ];
  return required.every((file) => fs.existsSync(file) && fs.statSync(file).isFile())
    ? { runtimeModulePath, modelDirectory }
    : null;
}

async function resolveDepthTool(): Promise<{ runtimeModulePath: string; modelDirectory: string }> {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("深度视频工具包目前只支持 Windows x64");
  }
  const configuredRoot = String(process.env.OXLYC_DEPTH_TOOL_DIR || "").trim();
  const bundledRoot = app.isPackaged
    ? path.join(process.resourcesPath, "depth-video-tool", "v1")
    : path.resolve(__dirname, "../../resources/depth-video-tool/v1");
  const root = configuredRoot || bundledRoot;
  const bundled = installedToolPaths(root);
  if (bundled) return bundled;
  // Keep existing offline installations usable during migration. Never download at runtime.
  if (!configuredRoot && !app.isPackaged) {
    const installed = installedToolPaths(path.join(app.getPath("userData"), "depth-video-tool", "v1"));
    if (installed) return installed;
  }
  throw new Error(`内置深度视频工具包缺失或不完整，请使用包含工具包的完整安装版本。不会联网下载。\n检查目录：${root}`);
}

async function runDepthWorker(input: OnnxDepthInput, jobDir: string): Promise<void> {
  const requestPath = path.join(jobDir, "depth-request.json");
  fs.writeFileSync(requestPath, JSON.stringify(input), "utf8");
  const workerPath = path.join(__dirname, "depthVideoWorker.js");
  await runDepthWorkerProcess(workerPath, requestPath, input.settings.inputSize);
}

const enqueueDepthJob = createDepthJobQueue();

export function generateDepthVideo(payload: Payload): Promise<{ url: string; assetId?: string; model: ModelId }> {
  return enqueueDepthJob(() => generateDepthVideoInWorker(payload));
}

async function generateDepthVideoInWorker(payload: Payload): Promise<{ url: string; assetId?: string; model: ModelId }> {
  if (!payload?.projectId || !payload.sourceUrl) throw new Error("缺少项目或源视频");
  if (payload.settings.model !== "vda-small") throw new Error("仅支持轻量 VDA Small 模型");
  const source = await resolveVideoLocalPath(payload.sourceUrl, payload.projectId);
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) {
    source.cleanup();
    throw new Error("找不到 ffmpeg");
  }
  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-depth-onnx-"));
  const depthScratchPath = path.join(jobDir, "aligned-depth.f32");
  const finalOutput = path.join(jobDir, "depth-video.mp4");
  try {
    const metadata = await probeMediaMetadata(source.filePath);
    if (metadata.kind !== "video" || !metadata.width || !metadata.height) throw new Error("无法读取源视频尺寸");
    const tool = await resolveDepthTool();
    await runDepthWorker({
      sourcePath: source.filePath,
      outputPath: finalOutput,
      depthScratchPath,
      ffmpegPath: ffmpeg,
      width: metadata.width,
      height: metadata.height,
      sourceFps: metadata.fps || 24,
      ...tool,
      settings: {
        inputSize: supportedInputSize(payload.settings.inputSize),
        maxResolution: allowedNumber(payload.settings.maxResolution, [720, 1280, 1920], 720),
        targetFps: allowedNumber(payload.settings.targetFps, [-1, 12, 15, 24, 30], 12),
        polarity: payload.settings.polarity,
        preserveAudio: payload.settings.preserveAudio,
        colorMap: payload.settings.colorMap,
      },
    }, jobDir);
    if (!fs.existsSync(finalOutput) || fs.statSync(finalOutput).size === 0) throw new Error("深度视频没有生成有效文件");
    const asset = moveAssetFile(
      payload.projectId,
      finalOutput,
      `depth-vda-small-fp16-${Date.now()}.mp4`,
      "video/mp4",
      {
        kind: "generated",
        ownerNodeId: payload.ownerNodeId || null,
        sourceUrl: payload.sourceUrl,
        processor: "video-depth",
        model: "vda-small",
        runtime: "onnx-directml-worker",
        precision: "fp16",
      },
    ) as { id: string; data: { url: string } };
    return { url: asset.data.url, assetId: asset.id, model: "vda-small" };
  } finally {
    source.cleanup();
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
}
