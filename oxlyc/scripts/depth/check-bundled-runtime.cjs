const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { validateBundle } = require("./check-bundled-tool.cjs");

const root = path.resolve(__dirname, "../../resources/depth-video-tool/v1");
if (!process.versions.electron) {
  validateBundle(root);
  const result = spawnSync(require("electron"), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) console.error(result.error);
  process.exitCode = result.status ?? 1;
} else {
  const ort = require(path.join(root, "node_modules/onnxruntime-node"));
  (async () => {
    for (const size of [392, 518, 700]) {
      const session = await ort.InferenceSession.create(path.join(root, `models/vda-small-fp16-${size}.onnx`), {
        executionProviders: ["dml"],
        enableMemPattern: false,
        executionMode: "sequential",
        graphOptimizationLevel: "disabled",
      });
      console.log(`Electron / DirectML: ${size} model loaded`);
      await session.release();
    }
  })().catch((error) => { console.error(error); process.exitCode = 1; });
}
