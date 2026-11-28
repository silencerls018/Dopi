const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function validateBundle(root) {
  const manifestPath = path.join(root, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`缺少内置深度视频工具包：${root}。请将完整 v1 工具包放入此目录后再打包；不会下载或发布缺少模型的安装包。`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.tool !== "oxlyc-depth-video" || manifest.version !== "1" || manifest.platform !== "win32-x64" || !Array.isArray(manifest.files)) {
    throw new Error("内置深度视频工具包 manifest 不匹配");
  }
  const required = [
    "node_modules/onnxruntime-node/package.json",
    "node_modules/onnxruntime-common/package.json",
    "licenses/Video-Depth-Anything-Apache-2.0.txt",
    "models/vda-small-fp16.weights",
    ...[392, 518, 700].map((size) => `models/vda-small-fp16-${size}.onnx`),
  ];
  for (const name of required) {
    if (!manifest.files.some((entry) => entry.path === name)) throw new Error(`工具包清单缺少 ${name}`);
  }
  for (const entry of manifest.files) {
    const file = path.resolve(root, entry.path);
    const relative = path.relative(path.resolve(root), file);
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("工具包清单包含越界路径");
    const data = fs.readFileSync(file);
    if (data.length !== entry.bytes || crypto.createHash("sha256").update(data).digest("hex") !== entry.sha256) {
      throw new Error(`内置深度视频工具包校验失败：${entry.path}`);
    }
  }
}

exports.validateBundle = validateBundle;
exports.default = async function beforePack(context) {
  if (context.electronPlatformName !== "win32") return;
  validateBundle(path.join(context.packager.projectDir, "resources", "depth-video-tool", "v1"));
};
