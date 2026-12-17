const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { prunePlatformBinaries } = require("./packaging/platform-binaries.cjs");
const { verifyReleaseArchive } = require("./packaging/verify-release.cjs");

exports.default = async function afterPack(context, { sourceRoot = context.packager.projectDir } = {}) {
  const resourcesPath = context.electronPlatformName === "darwin"
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
    : path.join(context.appOutDir, "resources");
  const unpackedNodeModulesPath = path.join(resourcesPath, "app.asar.unpacked", "node_modules");
  const pruned = prunePlatformBinaries(unpackedNodeModulesPath, context.electronPlatformName, context.arch);
  console.log(`[afterPack] kept ${pruned.target}; removed ${pruned.removed.length} foreign media runtimes`);
  if (context.electronPlatformName === "darwin") {
    require("./packaging/mac-audio-runtime.cjs").stageMacAudioRuntime(sourceRoot, resourcesPath, context.arch);
  }
  verifyReleaseArchive(path.join(resourcesPath, 'app.asar'), path.resolve(sourceRoot));
  require('./packaging/release-privacy.cjs').assertReleasePrivacy(resourcesPath);
  if (context.electronPlatformName === 'win32') {
    require('./packaging/windows-runtime.cjs').verifyWindowsRuntimeChecks(context.packager.projectDir, resourcesPath);
  }

  if (context.electronPlatformName !== "darwin") return;

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync("/usr/bin/codesign", [
    "--force",
    "--deep",
    "--sign",
    "-",
    "--timestamp=none",
    appPath,
  ], { stdio: "inherit" });
};
