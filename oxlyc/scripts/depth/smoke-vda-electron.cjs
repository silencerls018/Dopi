const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { once } = require("node:events");
const { spawn } = require("node:child_process");

async function main() {
  const [input, output, scratch, sizeRaw = "392"] = process.argv.slice(2);
  if (!input || !output || !scratch) throw new Error("usage: smoke-vda-electron <input> <output> <scratch> [size]");
  const size = Number(sizeRaw);
  const toolRoot = String(process.env.OXLYC_DEPTH_TOOL_DIR || "").trim();
  const ffmpegPath = require("@ffmpeg-installer/ffmpeg").path;
  const requestPath = `${scratch}.request.json`;
  fs.writeFileSync(requestPath, JSON.stringify({
    sourcePath: input,
    outputPath: output,
    depthScratchPath: scratch,
    ffmpegPath,
    width: 320,
    height: 180,
    sourceFps: 12,
    runtimeModulePath: toolRoot ? path.join(toolRoot, "node_modules", "onnxruntime-node") : path.resolve("node_modules/onnxruntime-node"),
    modelDirectory: toolRoot ? path.join(toolRoot, "models") : (process.env.OXLYC_DEPTH_ONNX_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "oxlyc", "depth-video-runtime", "onnx-v1")),
    settings: {
      inputSize: size,
      maxResolution: 720,
      targetFps: 12,
      polarity: "near-white",
      preserveAudio: false,
      colorMap: "inferno",
    },
  }));
  const worker = spawn(process.execPath, [path.resolve("dist-electron/video/depthVideoWorker.js"), requestPath], {
    windowsHide: true,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  const [code] = await once(worker, "close");
  fs.rmSync(requestPath, { force: true });
  if (code !== 0) throw new Error(`depth worker exited with ${code}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
