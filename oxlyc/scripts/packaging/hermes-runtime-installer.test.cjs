const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { spawnSync } = require('node:child_process');
const { buildFixture } = require('./build-hermes-installer-fixture.cjs');

const project = path.resolve(__dirname, '../..');
const windows = process.platform === 'win32';
let task, fixture;
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const ini = installDir => '\ufeff[runtime]\r\nschema=dopi-hermes-runtime/v1\r\nappId=com.oxlyc.app\r\ninstallDir=' + installDir + '\r\n';
before(() => {
  if (!windows) return;
  const artifacts = path.join(project, '.artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  assert(!fs.lstatSync(artifacts).isSymbolicLink());
  task = fs.mkdtempSync(path.join(artifacts, 'hermes-installer-'));
  fixture = buildFixture(path.join(task, 'compiled'));
});
function inTask(value) {
  const target = path.resolve(value);
  assert(target.startsWith(task + path.sep), 'All actual NSIS actions must stay in the new task fixture');
  return target;
}
function launch(exe, args) {
  inTask(exe);
  const run = spawnSync(exe, args, { windowsHide: true, windowsVerbatimArguments: true, timeout: 60_000 });
  if (run.error) throw run.error;
  return run.status;
}
function casePaths(name) {
  const base = inTask(path.join(task, name));
  const install = path.join(base, 'DOPI 中文 安装');
  const runtime = install + '.hermes-runtime';
  const owner = path.join(runtime, '.dopi-hermes-runtime-owner.ini');
  const data = path.join(base, 'user-data');
  fs.mkdirSync(data, { recursive: true });
  const sentinels = ['chat.db', 'roles/custom/SOUL.md', 'projects/source/script.txt'].map(relative => {
    const file = path.join(data, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'Keep exact user data: ' + relative + '\n');
    return { file, sha256: digest(file) };
  });
  return { base, install, runtime, owner, sentinels };
}
function verifyData(c) { for (const s of c.sentinels) assert.equal(digest(s.file), s.sha256); }
function install(c) {
  assert.equal(launch(fixture.installer, ['/S', '/D=' + inTask(c.install)]), 0);
  assert(fs.existsSync(path.join(c.install, 'fixture-program.txt')));
  assert.equal(fs.readFileSync(c.owner).readUInt16LE(0), 0xfeff);
  assert(fs.readFileSync(c.owner, 'utf16le').includes('installDir=' + c.install));
  for (const directory of ['stable', 'official', 'build']) {
    fs.mkdirSync(path.join(c.runtime, directory, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(c.runtime, directory, 'nested/runtime.txt'), directory + ' runtime fixture');
  }
  const uninstaller = inTask(path.join(c.base, 'Uninstall-Copy.exe'));
  fs.copyFileSync(path.join(c.install, 'Uninstall DOPI Fixture.exe'), uninstaller);
  return uninstaller;
}
function uninstall(c, exe, flags = []) {
  return launch(exe, ['/S', ...flags, '_?=' + inTask(c.install)]);
}
function runtimeFiles(c) {
  return ['stable', 'official', 'build'].map(dir => ({ file: path.join(c.runtime, dir, 'nested/runtime.txt'), text: dir + ' runtime fixture' }));
}
function verifyRuntime(c) { for (const f of runtimeFiles(c)) assert.equal(fs.readFileSync(f.file, 'utf8'), f.text); }

test('real NSIS checked uninstall removes only the owned runtime companion, including Chinese paths', { skip: !windows }, () => {
  const c = casePaths('selected');
  const exe = install(c);
  assert.equal(uninstall(c, exe), 0);
  assert(!fs.existsSync(c.runtime));
  verifyData(c);
});
test('real NSIS --updated preserves the complete runtime even though its section is selected', { skip: !windows }, () => {
  const c = casePaths('updated');
  const exe = install(c), marker = digest(c.owner);
  assert.equal(uninstall(c, exe, ['--updated']), 0);
  assert.equal(digest(c.owner), marker);
  verifyRuntime(c); verifyData(c);
});
test('real NSIS removes an unused owned companion before any runtime download', { skip: !windows }, () => {
  const c = casePaths('not-downloaded');
  assert.equal(launch(fixture.installer, ['/S', '/D=' + c.install]), 0);
  const exe = path.join(c.base, 'Uninstall-Copy.exe');
  fs.copyFileSync(path.join(c.install, 'Uninstall DOPI Fixture.exe'), exe);
  assert.equal(uninstall(c, exe), 0);
  assert(!fs.existsSync(c.runtime));
  verifyData(c);
});
test('real NSIS may initialize an empty unmarked companion, without adopting unknown contents', { skip: !windows }, () => {
  const c = casePaths('empty-companion');
  fs.mkdirSync(c.runtime, { recursive: true });
  const exe = install(c);
  assert.equal(uninstall(c, exe), 0);
  verifyData(c);
});
test('real NSIS reinstall accepts the TypeScript-compatible Unicode owner marker and preserves bytes', { skip: !windows }, () => {
  const c = casePaths('reinstall');
  install(c);
  fs.writeFileSync(c.owner, ini(c.install), 'utf16le');
  const marker = digest(c.owner);
  assert.equal(launch(fixture.installer, ['/S', '/D=' + c.install]), 0);
  assert.equal(digest(c.owner), marker);
  verifyRuntime(c); verifyData(c);
});
test('real runtimeStorage accepts the owner marker generated by real NSIS without rewriting it', { skip: !windows }, () => {
  const c = casePaths('typescript-interop'); install(c);
  const marker = digest(c.owner);
  const script = `const storage = require(${JSON.stringify(path.join(project, 'electron/ai/hermes/runtimeStorage.ts'))});
const paths = storage.resolveHermesRuntimeStorage(process.argv[1], process.argv[2]);
storage.prepareHermesRuntimeStorage(paths, {}).then(result => {
  if (result.migratedStable || result.legacyOfficialSelected) throw Error('Unexpected fixture migration');
  process.stdout.write('NSIS_MARKER_ACCEPTED');
}).catch(error => { console.error(error); process.exitCode = 1; });`;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e', script, path.join(c.install, 'DOPI.exe'), path.join(c.base, 'user-data')],
    { cwd: project, windowsHide: true, encoding: 'utf8', timeout: 60_000 });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'NSIS_MARKER_ACCEPTED');
  assert.equal(digest(c.owner), marker);
  verifyRuntime(c); verifyData(c);
});
test('real NSIS refuses a foreign owner marker without deleting any runtime or user data', { skip: !windows }, () => {
  const c = casePaths('wrong-marker'), exe = install(c);
  fs.writeFileSync(c.owner, ini(c.install).replace('com.oxlyc.app', 'com.other.app'), 'utf16le');
  const marker = digest(c.owner);
  assert.equal(uninstall(c, exe), 2);
  assert.equal(digest(c.owner), marker);
  verifyRuntime(c); verifyData(c);
});
test('real NSIS refuses unknown top-level files instead of treating them as runtime', { skip: !windows }, () => {
  const c = casePaths('unknown-content'), exe = install(c);
  const unknown = path.join(c.runtime, 'my-project.json');
  fs.writeFileSync(unknown, 'Unexpected user content must remain');
  assert.equal(uninstall(c, exe), 2);
  assert.equal(fs.readFileSync(unknown, 'utf8'), 'Unexpected user content must remain');
  verifyRuntime(c); verifyData(c);
});
test('real NSIS refuses a descendant junction and preserves its external target', { skip: !windows }, () => {
  const c = casePaths('child-junction'), exe = install(c);
  fs.symlinkSync(path.dirname(c.sentinels[0].file), path.join(c.runtime, 'build', 'linked-data'), 'junction');
  assert.equal(uninstall(c, exe), 2);
  assert(fs.lstatSync(path.join(c.runtime, 'build/linked-data')).isSymbolicLink());
  verifyRuntime(c); verifyData(c);
});
test('real NSIS treats an access-denied descendant enumeration as unsafe, not empty', { skip: !windows }, () => {
  const c = casePaths('denied-enumeration'), exe = install(c);
  const blocked = inTask(path.join(c.runtime, 'build', 'hidden-directory'));
  fs.mkdirSync(blocked);
  const file = path.join(blocked, 'preserve.txt');
  fs.writeFileSync(file, 'Unreadable enumeration must never authorize recursive cleanup');
  const identity = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(identity.status, 0);
  const sid = identity.stdout.trim();
  assert.match(sid, /^S-1-5-\d+(?:-\d+)+$/);
  const denied = spawnSync('icacls.exe', [blocked, '/deny', '*' + sid + ':(RD)'],
    { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(denied.status, 0, denied.stderr);
  try {
    assert.throws(() => fs.readdirSync(blocked), error => ['EACCES', 'EPERM'].includes(error.code));
    assert.equal(uninstall(c, exe), 2);
    verifyRuntime(c); verifyData(c);
  } finally {
    const restored = spawnSync('icacls.exe', [blocked, '/remove:d', '*' + sid],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    assert.equal(restored.status, 0, restored.stderr);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'Unreadable enumeration must never authorize recursive cleanup');
});
test('real NSIS refuses a runtime-root junction', { skip: !windows }, () => {
  const c = casePaths('root-junction'), exe = install(c);
  const moved = inTask(path.join(c.base, 'actual-runtime'));
  fs.renameSync(c.runtime, moved);
  fs.symlinkSync(moved, c.runtime, 'junction');
  assert.equal(uninstall(c, exe), 2);
  assert(fs.lstatSync(c.runtime).isSymbolicLink());
  verifyRuntime(c); verifyData(c);
});
test('real NSIS refuses a reparse point in the companion parent chain', { skip: !windows }, () => {
  const c = casePaths('parent-junction'), exe = install(c);
  const alias = inTask(path.join(task, 'parent-alias'));
  fs.symlinkSync(c.base, alias, 'junction');
  assert.equal(launch(exe, ['/S', '_?=' + path.join(alias, path.basename(c.install))]), 2);
  verifyRuntime(c); verifyData(c);
});
test('real NSIS rejects --delete-app-data before removing the application or its data', { skip: !windows }, () => {
  const c = casePaths('delete-user-data-rejected'), exe = install(c);
  assert.equal(uninstall(c, exe, ['--delete-app-data']), 2);
  assert(fs.existsSync(path.join(c.install, 'fixture-program.txt')));
  verifyRuntime(c); verifyData(c);
});
function installWithoutCompanion(c) {
  assert.equal(launch(fixture.installer, ['/S', '/D=' + inTask(c.install)]), 0);
  assert(fs.existsSync(path.join(c.install, 'fixture-program.txt')));
  const exe = inTask(path.join(c.base, 'Uninstall-Copy.exe'));
  fs.copyFileSync(path.join(c.install, 'Uninstall DOPI Fixture.exe'), exe);
  assert.equal(uninstall(c, exe, ['--updated']), 0);
  assert.equal(launch(fixture.installer, ['/S', '/D=' + inTask(c.install)]), 0);
  assert(fs.existsSync(path.join(c.install, 'fixture-program.txt')));
  // The optional cleanup section still refuses unowned runtime content.
  assert.equal(uninstall(c, exe), 2);
  assert(!fs.existsSync(path.join(c.install, 'fixture-program.txt')));
  verifyData(c);
}
test('real NSIS installs and upgrades Dopi without adopting a nonempty unmarked companion', { skip: !windows }, () => {
  const c = casePaths('unmarked');
  fs.mkdirSync(c.runtime, { recursive: true });
  const unknown = path.join(c.runtime, 'my-role.txt');
  fs.writeFileSync(unknown, 'Preserve unknown role');
  installWithoutCompanion(c);
  assert(!fs.existsSync(c.owner));
  assert.equal(fs.readFileSync(unknown, 'utf8'), 'Preserve unknown role');
});
test('real NSIS skips a conflicting file in place of an optional runtime', { skip: !windows }, () => {
  const c = casePaths('blocked-by-file');
  fs.writeFileSync(c.runtime, 'unrelated file');
  installWithoutCompanion(c);
  assert.equal(fs.readFileSync(c.runtime, 'utf8'), 'unrelated file');
});
test('real NSIS does not claim another product runtime when installing Dopi', { skip: !windows }, () => {
  const c = casePaths('foreign-install');
  fs.mkdirSync(c.runtime, { recursive: true });
  fs.writeFileSync(c.owner, ini(c.install).replace('com.oxlyc.app', 'com.other.app'), 'utf16le');
  const marker = digest(c.owner);
  installWithoutCompanion(c);
  assert.equal(digest(c.owner), marker);
});
test('real NSIS skips a junction without writing a marker in its empty target', { skip: !windows }, () => {
  const c = casePaths('redirected-install');
  const other = inTask(path.join(c.base, 'empty-other'));
  fs.mkdirSync(other);
  fs.symlinkSync(other, c.runtime, 'junction');
  installWithoutCompanion(c);
  assert(fs.lstatSync(c.runtime).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(other), []);
});
test('the same include leaves other product identities unchanged', { skip: !windows }, () => {
  const other = buildFixture(path.join(task, 'compiled-other'), 'com.other.app');
  const c = casePaths('other-product');
  assert.equal(launch(other.installer, ['/S', '/D=' + c.install]), 0);
  assert(!fs.existsSync(c.runtime));
  const exe = path.join(c.base, 'Other-Uninstall.exe');
  fs.copyFileSync(path.join(c.install, 'Uninstall DOPI Fixture.exe'), exe);
  assert.equal(uninstall(c, exe), 0);
  verifyData(c);
});

test('real V8 NSIS uses the same placement, keeps its identity, and preserves runtime on upgrade', { skip: !windows }, () => {
  const v8 = buildFixture(path.join(task, 'compiled-v8'), 'com.oxlyc.v8');
  const c = casePaths('v8');
  assert.equal(launch(v8.installer, ['/S', '/D=' + c.install]), 0);
  assert(fs.readFileSync(c.owner, 'utf16le').includes('appId=com.oxlyc.v8'));
  const script = `const s = require(${JSON.stringify(path.join(project, 'electron/ai/hermes/runtimeStorage.ts'))});
s.prepareHermesRuntimeStorage(s.resolveHermesRuntimeStorage(process.argv[1], process.argv[2], 'com.oxlyc.v8'), {})
 .catch(error => { console.error(error); process.exitCode = 1; });`;
  const check = spawnSync(process.execPath, ['--import', 'tsx', '-e', script, path.join(c.install, 'DOPI.exe'), path.join(c.base, 'user-data')],
    { cwd: project, windowsHide: true, encoding: 'utf8', timeout: 60_000 });
  assert.equal(check.status, 0, check.stderr);
  const exe = path.join(c.base, 'V8-Uninstall.exe');
  fs.copyFileSync(path.join(c.install, 'Uninstall DOPI Fixture.exe'), exe);
  assert.equal(uninstall(c, exe, ['--updated']), 0);
  assert(fs.existsSync(c.owner));
  assert.equal(launch(v8.installer, ['/S', '/D=' + c.install]), 0);
  assert.equal(uninstall(c, exe), 0);
  assert(!fs.existsSync(c.runtime)); verifyData(c);
});

test('custom uninstall initialization composes with the shared Hermes storage section', {
  skip: !windows || !fs.existsSync(path.join(project, 'build/private-data-uninstall.nsh')),
}, () => {
  const custom = buildFixture(path.join(task, 'compiled-custom'), 'com.oxlyc.v8', { include: path.join(project, 'build/private-data-uninstall.nsh') });
  const c = casePaths('custom');
  assert.equal(launch(custom.installer, ['/S', '/D=' + c.install]), 0);
  assert(fs.readFileSync(c.owner, 'utf16le').includes('appId=com.oxlyc.v8'));
  const exe = path.join(c.base, 'Custom-Uninstall.exe');
  fs.copyFileSync(path.join(c.install, 'Uninstall DOPI Fixture.exe'), exe);
  assert.equal(uninstall(c, exe), 0);
  assert(!fs.existsSync(c.runtime)); verifyData(c);
});
