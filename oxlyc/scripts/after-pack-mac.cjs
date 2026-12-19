const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { prunePlatformBinaries } = require("./packaging/platform-binaries.cjs");
const { auditPackagedMedia, auditPackagedPty } = require("./packaging/audit-packaged-media.cjs");
const { verifyReleaseArchive } = require("./packaging/verify-release.cjs");
const { verifyRuntimeChecks } = require("./packaging/runtime-entries.cjs");

// Some installers ship their executable as 0644 and normally fix it in postinstall.
// Repair only the packaged copy, including when the builder hard-linked dependencies.
function prepareMacExecutables(modules, target) {
  for (const name of [`@ffmpeg-installer/${target}/ffmpeg`, `@ffprobe-installer/${target}/ffprobe`,
    `node-pty/prebuilds/${target}/spawn-helper`]) {
    const file = path.join(modules, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || (stat.mode & 0o111) === 0o111) continue;
    if (stat.nlink > 1) {
      fs.copyFileSync(file, file + '.copy', fs.constants.COPYFILE_EXCL);
      fs.renameSync(file + '.copy', file);
    }
    fs.chmodSync(file, 0o755);
  }
}

// Sign nested Electron bundles first. The separately signed Node in Resources
// must retain its upstream signature and the digest pinned inside the ASAR.
function signMacApp(appPath, run = execFileSync) {
  const codesign = (...args) => run('/usr/bin/codesign', args, { stdio: 'inherit' });
  const sign = ['--force', '--sign', '-', '--timestamp=none'];
  const frameworks = path.join(appPath, 'Contents/Frameworks');
  for (const item of fs.readdirSync(frameworks, { withFileTypes: true })) {
    if (item.isDirectory() && /\.(app|framework)$/.test(item.name)) {
      codesign(...sign, '--deep', path.join(frameworks, item.name));
    }
  }
  codesign(...sign, appPath);
  codesign('--verify', '--strict', path.join(appPath, 'Contents/Resources/node-runtime/node'));
  codesign('--verify', '--strict', '--deep', appPath);
}

exports.signMacApp = signMacApp;

exports.default = async function afterPack(context, { sourceRoot = context.packager.projectDir } = {}) {
  const resourcesPath = context.electronPlatformName === "darwin"
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
    : path.join(context.appOutDir, "resources");
  const unpackedNodeModulesPath = path.join(resourcesPath, "app.asar.unpacked", "node_modules");
  const pruned = prunePlatformBinaries(unpackedNodeModulesPath, context.electronPlatformName, context.arch);
  if (context.electronPlatformName === "darwin") prepareMacExecutables(unpackedNodeModulesPath, pruned.target);
  auditPackagedMedia(unpackedNodeModulesPath, context.electronPlatformName, context.arch);
  auditPackagedPty(unpackedNodeModulesPath, pruned.target);
  console.log(`[afterPack] kept ${pruned.target}; removed ${pruned.removed.length} foreign media runtimes`);
  if (context.electronPlatformName === "darwin") {
    require("./packaging/mac-audio-runtime.cjs").stageMacAudioRuntime(sourceRoot, resourcesPath, context.arch);
  }
  verifyReleaseArchive(path.join(resourcesPath, 'app.asar'), path.resolve(sourceRoot));
  require('./packaging/release-privacy.cjs').assertReleasePrivacy(resourcesPath);
  if (context.electronPlatformName === 'win32' || context.electronPlatformName === 'darwin') {
    verifyRuntimeChecks(context.packager.projectDir, resourcesPath, pruned.target);
  }

  if (context.electronPlatformName !== "darwin") return;

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  signMacApp(appPath);
  verifyRuntimeChecks(context.packager.projectDir, resourcesPath, pruned.target);
};
