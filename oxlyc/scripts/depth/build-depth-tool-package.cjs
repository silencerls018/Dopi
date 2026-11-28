const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const repoRoot = path.resolve(__dirname, "../..");
const artifactRoot = path.join(repoRoot, ".artifacts", "depth-video-tool");
const stagingRoot = path.join(artifactRoot, "v1");
const archivePath = path.join(artifactRoot, "oxlyc-depth-video-tool-win-x64-v1.zip");
const modelSource = process.env.OXLYC_DEPTH_ONNX_DIR
  || path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "oxlyc", "depth-video-runtime", "onnx-v1");
const vdaSource = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "oxlyc", "depth-video-runtime", "Video-Depth-Anything");

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function copyFile(source, target) {
  if (!fs.existsSync(source)) throw new Error(`missing package input: ${source}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function copyDirectory(source, target) {
  if (!fs.existsSync(source)) throw new Error(`missing package input: ${source}`);
  fs.cpSync(source, target, { recursive: true });
}

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

fs.mkdirSync(artifactRoot, { recursive: true });
fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.rmSync(archivePath, { force: true });

const ortPackageFile = require.resolve("onnxruntime-node/package.json");
const ortRoot = path.dirname(ortPackageFile);
const commonRoot = path.join(path.dirname(ortRoot), "onnxruntime-common");
const ortTarget = path.join(stagingRoot, "node_modules", "onnxruntime-node");
const commonTarget = path.join(stagingRoot, "node_modules", "onnxruntime-common");

copyFile(path.join(ortRoot, "package.json"), path.join(ortTarget, "package.json"));
copyFile(path.join(ortRoot, "README.md"), path.join(ortTarget, "README.md"));
copyDirectory(path.join(ortRoot, "dist"), path.join(ortTarget, "dist"));
copyDirectory(path.join(ortRoot, "bin", "napi-v6", "win32", "x64"), path.join(ortTarget, "bin", "napi-v6", "win32", "x64"));
copyFile(path.join(commonRoot, "package.json"), path.join(commonTarget, "package.json"));
copyFile(path.join(commonRoot, "README.md"), path.join(commonTarget, "README.md"));
copyDirectory(path.join(commonRoot, "dist"), path.join(commonTarget, "dist"));

const modelsTarget = path.join(stagingRoot, "models");
for (const name of [
  "vda-small-fp16.weights",
  "vda-small-fp16-392.onnx",
  "vda-small-fp16-518.onnx",
  "vda-small-fp16-700.onnx",
]) copyFile(path.join(modelSource, name), path.join(modelsTarget, name));

copyFile(path.join(vdaSource, "LICENSE"), path.join(stagingRoot, "licenses", "Video-Depth-Anything-Apache-2.0.txt"));
const files = listFiles(stagingRoot).map((file) => ({
  path: path.relative(stagingRoot, file).replaceAll("\\", "/"),
  bytes: fs.statSync(file).size,
  sha256: sha256(file),
}));
fs.writeFileSync(path.join(stagingRoot, "manifest.json"), JSON.stringify({
  schemaVersion: 1,
  tool: "oxlyc-depth-video",
  version: "1",
  platform: "win32-x64",
  model: "Video Depth Anything Small FP16 ONNX",
  runtime: "Microsoft ONNX Runtime 1.29.0 DirectML",
  files,
}, null, 2));

const powershell = process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
const result = spawnSync(powershell, [
  "-NoProfile", "-NonInteractive", "-Command",
  "Compress-Archive -Path (Join-Path $env:OXLYC_DEPTH_PACKAGE_SOURCE '*') -DestinationPath $env:OXLYC_DEPTH_PACKAGE_ARCHIVE -CompressionLevel Optimal -Force",
], {
  stdio: "inherit",
  windowsHide: true,
  env: { ...process.env, OXLYC_DEPTH_PACKAGE_SOURCE: stagingRoot, OXLYC_DEPTH_PACKAGE_ARCHIVE: archivePath },
});
if (result.status !== 0) process.exit(result.status || 1);

console.log(JSON.stringify({
  archivePath,
  bytes: fs.statSync(archivePath).size,
  sha256: sha256(archivePath),
}, null, 2));
