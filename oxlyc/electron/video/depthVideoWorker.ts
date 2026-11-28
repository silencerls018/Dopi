import fs from "node:fs";
import { runOnnxDepthVideo, type OnnxDepthInput } from "./depthVideoOnnx";
import { lowerDepthProcessPriority } from "./depthVideoScheduling";

async function main(): Promise<void> {
  lowerDepthProcessPriority();
  const requestPath = process.argv[2];
  if (!requestPath) throw new Error("缺少深度视频任务文件");
  const input = JSON.parse(fs.readFileSync(requestPath, "utf8")) as OnnxDepthInput;
  await runOnnxDepthVideo(input);
}

// UtilityProcess owns a live parent port; finish the service explicitly instead
// of waiting for Node's event loop to become empty after the ONNX task.
void main().then(() => process.exit(0), (error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`, () => process.exit(1));
});
