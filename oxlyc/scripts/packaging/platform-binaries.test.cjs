const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { auditPackagedMedia, auditPackagedPty } = require("./audit-packaged-media.cjs");
const { prunePlatformBinaries, targetPackageName } = require("./platform-binaries.cjs");

assert.equal(targetPackageName("darwin", 3), "darwin-arm64");
assert.equal(targetPackageName("win32", "x64"), "win32-x64");
assert.throws(() => targetPackageName("darwin", "universal"), /Unsupported packaged media target/);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-packaging-test-"));
function binary(relative, data = 'binary') {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data, { mode: 0o755 });
}
binary('@ffmpeg-installer/darwin-arm64/ffmpeg');
assert.throws(() => auditPackagedMedia(root, 'darwin', 3), /ffprobe/);
binary('@ffprobe-installer/darwin-arm64/ffprobe', '');
assert.throws(() => auditPackagedMedia(root, 'darwin', 3), /ffprobe/);
binary('@ffprobe-installer/darwin-arm64/ffprobe');
if (process.platform !== 'win32') {
  const file = path.join(root, '@ffprobe-installer/darwin-arm64/ffprobe');
  fs.chmodSync(file, 0o644);
  assert.throws(() => auditPackagedMedia(root, 'darwin', 3), /ffprobe/);
  fs.chmodSync(file, 0o755);
}
for (const family of ["ffmpeg", "ffprobe"]) {
  const familyPath = path.join(root, `@${family}-installer`);
  fs.mkdirSync(familyPath, { recursive: true });
  for (const packageName of ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"]) {
    fs.mkdirSync(path.join(familyPath, packageName), { recursive: true });
  }
}
assert.throws(() => auditPackagedMedia(root, 'darwin', 3), /Foreign packaged media/);
const result = prunePlatformBinaries(root, "darwin", 3);
assert.equal(result.target, "darwin-arm64");
assert.equal(result.removed.length, 6);
assert.ok(fs.existsSync(path.join(root, "@ffmpeg-installer", "darwin-arm64")));
assert.ok(fs.existsSync(path.join(root, "@ffprobe-installer", "darwin-arm64")));
assert.ok(!fs.existsSync(path.join(root, "@ffmpeg-installer", "win32-x64")));
assert.ok(!fs.existsSync(path.join(root, "@ffprobe-installer", "linux-x64")));
const audit = auditPackagedMedia(root, "darwin", 3);
assert.equal(audit.target, "darwin-arm64");
assert.deepEqual(audit.families.ffmpeg.map(({ packageName }) => packageName), ["darwin-arm64"]);
assert.deepEqual(audit.families.ffprobe.map(({ packageName }) => packageName), ["darwin-arm64"]);
binary('node-pty/prebuilds/darwin-arm64/pty.node');
assert.throws(() => auditPackagedPty(root, 'darwin-arm64'), /spawn-helper/);
binary('node-pty/prebuilds/darwin-arm64/spawn-helper');
auditPackagedPty(root, 'darwin-arm64');
binary('node-pty/prebuilds/win32-x64/pty.node');
assert.throws(() => auditPackagedPty(root, 'darwin-arm64'), /Foreign node-pty/);
fs.rmSync(root, { recursive: true, force: true });

console.log("PACKAGED MEDIA BINARY TEST PASS");

