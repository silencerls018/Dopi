import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { verifyReleaseArchive } = require('./verify-release.cjs');
const fromBuilder = createRequire(require.resolve('electron-builder'));
const asar = createRequire(fromBuilder.resolve('app-builder-lib'))('@electron/asar');
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-release-content-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const retirementEntry = 'resources/hermes-plugins/oxlyc-project-board/__init__.py';
function agentFixtures(input, omit) {
  const dependencies = require('../../package.json').dependencies;
  for (const alias of ['@qoder-ai/qoder-agent-sdk', 'qoder-sdk-legacy', '@tencent-ai/agent-sdk']) {
    const name = alias === 'qoder-sdk-legacy' ? '@qoder-ai/qoder-agent-sdk' : alias;
    const version = dependencies[alias].replace('npm:' + name + '@', '');
    const main = name === '@tencent-ai/agent-sdk' ? 'lib/index.js' : 'dist/index.js';
    const dir = path.join(input, 'node_modules', alias);
    fs.mkdirSync(path.dirname(path.join(dir, main)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, main, version }));
    if (alias !== omit) fs.writeFileSync(path.join(dir, main),
      "if(process.env.PATH || process.env.NODE_PATH) throw Error('Leaked build path');" +
      "exports.query = exports.startDaemon = exports.qodercliAuth = () => {}; exports.ProcessTransport = { default: {} };");
  }
  if (omit !== 'doubao-bridge') {
    fs.mkdirSync(path.join(input, 'resources/doubao-bridge'), { recursive: true });
    fs.writeFileSync(path.join(input, 'resources/doubao-bridge/bridge.mjs'),
      'export function connectionStatus() {} export function probe() {} export function runCanvas() {}');
  }
}
async function archive(files, { omitSeedFile, omitRetirement, omitShot, entries, omitAgent } = {}) {
  const fixture = fs.mkdtempSync(path.join(root, 'archive-'));
  const input = path.join(fixture, 'input');
  const seed = 'resources/writing-skills/cinematic-director';
  fs.cpSync(new URL('../../' + seed + '/', import.meta.url), path.join(input, seed), {
    recursive: true, filter: source => !omitSeedFile || path.basename(source) !== omitSeedFile,
  });
  const dramaSkill = 'resources/drama-master-table/drama-master-table.zip';
  const artwork = [1, 2, 3, 5, 6, 7, 8];
  fs.mkdirSync(path.join(input, 'dist/assets'), { recursive: true });
  for (const id of artwork) {
    if (id !== omitShot) fs.copyFileSync(new URL(`../../resources/onboarding-demo/shot-${id}.jpg`, import.meta.url),
      path.join(input, `dist/assets/shot-${id}-hash.jpg`));
  }
  fs.writeFileSync(path.join(input, 'dist/assets/cards.js'),
    artwork.map(id => `new URL("shot-${id}-hash.jpg", import.meta.url)`).join('\n'));
  if (!omitRetirement) {
    fs.mkdirSync(path.dirname(path.join(input, retirementEntry)), { recursive: true });
    fs.copyFileSync(new URL('../../' + retirementEntry, import.meta.url), path.join(input, retirementEntry));
  }
  fs.mkdirSync(path.dirname(path.join(input, dramaSkill)), { recursive: true });
  fs.copyFileSync(new URL('../../' + dramaSkill, import.meta.url), path.join(input, dramaSkill));
  agentFixtures(input, omitAgent);
  for (const file of files) {
    const destination = path.join(input, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, 'fixture');
  }
  if (entries) fs.cpSync(entries, input, { recursive: true });
  require('./prompt-library-distribution.cjs').prepareReleasePromptLibrary(input);
  const output = path.join(fixture, 'app.asar');
  // createPackage returns the output stream before the last file has necessarily flushed.
  await finished(await asar.createPackageWithOptions(input, output, { unpack: '**/prepare_home.py' }));
  return output;
}

it('rejects compiled test fixtures, sourcemaps and the duplicate public tree in the actual asar', async () => {
  const output = await archive(['dist-electron/crew/planFixtures.js', 'dist-electron/testSupport/fake.js',
    'dist-electron/catalog/fixtures/demo.json', 'node_modules/example/index.js.map', 'public/icon.png']);
  expect(() => verifyReleaseArchive(output, root)).toThrow('Release contains excluded or stale files');
});

it('rejects old JavaScript after its source has been deleted', async () => {
  const output = await archive(['dist-electron/main.js', 'dist-electron/deleted.js']);
  fs.mkdirSync(path.join(root, 'electron'));
  fs.writeFileSync(path.join(root, 'electron/main.ts'), 'export {};');
  expect(() => verifyReleaseArchive(output, root)).toThrow('dist-electron/deleted.js');
});

it('rejects retired expression portraits left in an old renderer build', async () => {
  const output = await archive(['dist/index.html', 'dist/prompt-media/expressions/builtin-expr-joy-1.webp']);
  expect(() => verifyReleaseArchive(output, root)).toThrow('dist/prompt-media/expressions/');
});

it('ships just the original retirement hook and no build-time terminal binaries', async () => {
  const missing = await archive([], { omitRetirement: true });
  const changed = await archive([retirementEntry]);
  for (const output of [missing, changed]) expect(() => verifyReleaseArchive(output, root)).toThrow('retirement entry');
  const extra = await archive(['resources/hermes-plugins/oxlyc-project-board/crew-gate-runtime.json',
    'node_modules/node-pty/third_party/conpty/1.23/win10-x64/OpenConsole.exe']);
  expect(() => verifyReleaseArchive(extra, root)).toThrow('crew-gate-runtime.json');
  expect(() => verifyReleaseArchive(extra, root)).toThrow('OpenConsole.exe');
});

it('requires the referenced Vite copy of each archive illustration without its resource duplicate', async () => {
  const missing = await archive([], { omitShot: 5 });
  expect(() => verifyReleaseArchive(missing, root)).toThrow('shot-5.jpg');
  const duplicate = await archive(['resources/onboarding-demo/shot-8.jpg']);
  expect(() => verifyReleaseArchive(duplicate, root)).toThrow('duplicate archive artwork');
  const changed = await archive(['dist/assets/shot-3-hash.jpg']);
  expect(() => verifyReleaseArchive(changed, root)).toThrow('differs from its source');
  const unused = await archive(['dist/assets/cards.js']);
  expect(() => verifyReleaseArchive(unused, root)).toThrow('Unreferenced archive artwork');
});

it.each(['@tencent-ai/agent-sdk/cli', '@tencent-ai/codebuddy-code', '@openai/codex', '@openai/codex-win32-x64', '@minimax-ai/code',
  '@qoder-ai/qoder-agent-sdk/dist/_bundled', 'qoder-sdk-legacy/dist/_bundled', '@qoder-ai/qoder-agent-sdk/dist/_worker'])(
  'excludes the on-demand canvas client %s even when a dependency collector adds it', async name => {
    const output = await archive([`node_modules/${name}/bin/client`]);
    expect(() => verifyReleaseArchive(output, root)).toThrow(name);
  });

it.each(['@qoder-ai/qoder-agent-sdk', 'qoder-sdk-legacy', '@tencent-ai/agent-sdk', 'doubao-bridge'])(
  'rejects missing packaged %s even when the build machine has it', async omitAgent => {
    const output = await archive([], { omitAgent });
    expect(() => verifyReleaseArchive(output, root)).toThrow('Missing agent entry: ' + (omitAgent === 'doubao-bridge' ? 'resources/' : 'node_modules/') + omitAgent);
  });

it('imports the packaged SDK with empty PATH and disallows fallback into the build tree', async () => {
  const entries = path.join(root, 'entries');
  const dependency = path.join(root, 'node_modules/ambient-dependency');
  const sdk = path.join(entries, 'node_modules/qoder-sdk-legacy/dist');
  fs.mkdirSync(sdk, { recursive: true });
  fs.mkdirSync(dependency, { recursive: true });
  fs.writeFileSync(path.join(dependency, 'index.js'), 'exports.query = () => {};');
  fs.writeFileSync(path.join(sdk, 'index.js'), "module.exports = require('ambient-dependency');");
  const output = await archive([], { entries });
  expect(() => verifyReleaseArchive(output, root)).toThrow('Agent import escaped app.asar: ambient-dependency');
});

it('detects when an alias was flattened onto a different version during packaging', async () => {
  const entries = path.join(root, 'entries');
  const sdk = path.join(entries, 'node_modules/qoder-sdk-legacy');
  fs.mkdirSync(sdk, { recursive: true });
  fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ name: '@qoder-ai/qoder-agent-sdk', version: '0.0.0', main: 'dist/index.js' }));
  const output = await archive([], { entries });
  expect(() => verifyReleaseArchive(output, root)).toThrow('Incorrect SDK version for qoder-sdk-legacy');
});

it('accepts current application output and the separately bundled official gateway', async () => {
  const output = await archive(['dist-electron/main.js', 'dist-electron/ai/hermes/officialGateway.cjs', 'dist/index.html']);
  fs.mkdirSync(path.join(root, 'electron'));
  fs.writeFileSync(path.join(root, 'electron/main.ts'), 'export {};');
  expect(verifyReleaseArchive(output, root)).toMatchObject({ staleFiles: 0, excludedFiles: 0 });
});

it('requires the complete editable writing Skill seed in the actual ASAR and excludes other writing packages', async () => {
  const missing = await archive([], { omitSeedFile: 'workflow.md' });
  expect(() => verifyReleaseArchive(missing, root)).toThrow('docs/workflow.md');
  const extra = await archive(['resources/writing-skills/personal.skill']);
  expect(() => verifyReleaseArchive(extra, root)).toThrow('Unexpected release writing Skill file');
});

it('audits a source-free distribution stage and verifies both packaged Windows entry points', async ({ onTestFinished }) => {
  const node = require('../runtime/prepare-node-runtime.cjs');
  const original = node.executableHash;
  onTestFinished(() => { node.executableHash = original; });
  node.executableHash = createHash('sha256').update('test-node').digest('hex');
  const stage = path.join(root, 'stage');
  const script = 'resources/hermes-native-bots/prepare_home.py';
  fs.mkdirSync(path.dirname(path.join(stage, script)), { recursive: true });
  fs.writeFileSync(path.join(stage, script), 'fixture');
  const entries = require('./windows-runtime.cjs').stageWindowsRuntimeChecks(stage);
  const output = await archive(['dist-electron/main.js', script], { entries });
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(source, 'electron/main.ts'), 'export {};');
  const appOutDir = path.join(root, 'packaged');
  const resources = path.join(appOutDir, 'resources');
  const binary = path.join(resources, 'node-runtime/node.exe');
  const unpacked = path.join(resources, 'app.asar.unpacked', script);
  fs.mkdirSync(path.dirname(binary), { recursive: true });
  fs.mkdirSync(path.dirname(unpacked), { recursive: true });
  const modules = path.join(resources, 'app.asar.unpacked/node_modules');
  const pty = path.join(modules, 'node-pty/prebuilds/win32-x64');
  fs.mkdirSync(path.join(pty, 'conpty'), { recursive: true });
  for (const name of ['pty.node', 'winpty-agent.exe', 'winpty.dll', 'conpty.node', 'conpty_console_list.node',
    'conpty/conpty.dll', 'conpty/OpenConsole.exe']) fs.writeFileSync(path.join(pty, name), 'test-pty');
  for (const family of ['ffmpeg', 'ffprobe']) {
    const directory = path.join(modules, `@${family}-installer/win32-x64`);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, family + '.exe'), 'test-media');
  }
  fs.writeFileSync(binary, 'test-node');
  fs.copyFileSync(path.join(stage, script), unpacked);
  fs.copyFileSync(output, path.join(resources, 'app.asar'));
  const context = { appOutDir, electronPlatformName: 'win32', arch: 1, packager: { projectDir: stage } };
  const { default: afterPack } = require('../after-pack-mac.cjs');
  await expect(afterPack(context)).rejects.toThrow('stale files');
  await expect(afterPack(context, { sourceRoot: path.join(source, 'nested', '..') })).resolves.toBeUndefined();
  for (const file of [path.join(pty, 'conpty/conpty.dll'), path.join(pty, 'winpty-agent.exe'),
    path.join(modules, '@ffmpeg-installer/win32-x64/ffmpeg.exe')]) {
    const original = fs.readFileSync(file);
    fs.unlinkSync(file);
    await expect(afterPack(context, { sourceRoot: source })).rejects.toThrow(path.basename(file));
    fs.writeFileSync(file, original);
  }
  for (const file of [binary, unpacked]) {
    const originalBytes = fs.readFileSync(file);
    fs.writeFileSync(file, 'replaced');
    await expect(afterPack(context, { sourceRoot: source })).rejects.toThrow('DOPI_RUNTIME_INTEGRITY_FAILED');
    fs.writeFileSync(file, originalBytes);
  }
});

it.each(['arm64', 'x64'])('Mac %s refuses another architecture and tampered runtime files', async arch => {
  const runtime = require('../runtime/prepare-node-runtime.cjs');
  const { stageRuntimeChecks, verifyRuntimeChecks } = require('./runtime-entries.cjs');
  const script = 'resources/hermes-native-bots/prepare_home.py';
  const resources = path.join(root, 'Dopi.app/Contents/Resources');
  const dir = path.join(resources, 'node-runtime');
  const binary = path.join(dir, 'node');
  const target = 'darwin-' + arch;
  const other = arch === 'arm64' ? 'x64' : 'arm64';
  const actual = runtime.macNode;
  expect(actual(arch).executableSha256).not.toBe(actual(other).executableSha256);
  expect(() => actual('universal')).toThrow('Unsupported');
  // Exercise the real verifier without downloading Node in a unit test.
  runtime.macNode = cpu => ({ ...actual(cpu), executableSha256: createHash('sha256').update(cpu).digest('hex') });
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.dirname(path.join(root, script)), { recursive: true });
    fs.writeFileSync(path.join(root, script), 'fixture');
    const entries = stageRuntimeChecks(root, target);
    const otherEntries = stageRuntimeChecks(root, 'darwin-' + other);
    expect(otherEntries).not.toBe(entries);
    const archivePath = await archive([script], { entries });
    fs.copyFileSync(archivePath, path.join(resources, 'app.asar'));
    fs.cpSync(archivePath + '.unpacked', path.join(resources, 'app.asar.unpacked'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'LICENSE'), 'license');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(runtime.macNode(arch)));
    fs.writeFileSync(binary, arch, { mode: 0o755 });
    const check = () => verifyRuntimeChecks(root, resources, target);
    expect(check).not.toThrow();
    expect(() => verifyRuntimeChecks(root, resources, 'darwin-' + other)).toThrow('Invalid packaged runtime check');
    fs.writeFileSync(binary, other);
    expect(check).toThrow('DOPI_RUNTIME_INTEGRITY_FAILED');
    fs.writeFileSync(binary, arch);
    fs.writeFileSync(path.join(resources, 'app.asar.unpacked', script), 'replaced');
    expect(check).toThrow('DOPI_RUNTIME_INTEGRITY_FAILED');
  } finally {
    runtime.macNode = actual;
  }
});

it('keeps exclusions effective after electron-builder normalizes mixed string and file-set configuration', () => {
  const { doMergeConfigs } = fromBuilder('app-builder-lib/out/util/config/config.js');
  const { FileMatcher } = fromBuilder('app-builder-lib/out/fileMatcher.js');
  const manifest = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const config = doMergeConfigs([manifest.build]);
  const defaultSet = config.files.find(set => set.from === undefined && set.to === undefined);
  const filter = new FileMatcher(root, path.join(root, 'destination'), value => value, defaultSet.filter).createFilter();
  for (const [file, included] of [
    ['resources/prompt-library/prompts.json', false], ['resources/prompt-library/media/private.png', false],
    ['resources/runtime-integrity.json', false],
    ['resources/prompt-library/sync-target.json', false], ['resources/film-crew-profiles-v2/profiles/director/SKILL.md', true],
    ['resources/writing-skills/cinematic-director/SKILL.md', true],
    ['resources/writing-skills/cinematic-director/modules/visual_hook.md', true],
    [retirementEntry, true], ['resources/hermes-plugins/oxlyc-role-wiki/__init__.py', true],
    ['resources/hermes-plugins/oxlyc-project-board/crew-gate-runtime.json', false],
    ['resources/hermes-plugins/oxlyc-project-board/test_workflow.py', false],
    ['resources/hermes-plugins/oxlyc-project-board/other/__init__.py', false],
    ...[1, 2, 3, 5, 6, 7, 8].map(id => [`resources/onboarding-demo/shot-${id}.jpg`, false]),
    ['resources/onboarding-demo/shot-4.jpg', true], ['resources/onboarding-demo/kid.jpg', true],
    ['resources/onboarding-demo/robot.jpg', true], ['dist/assets/shot-1-hash.jpg', true],
    ['dist-electron/main.js', true], ['dist/index.html', true],
    ['dist-electron/main.js.map', false], ['dist-electron/testSupport/fake.js', false],
    ['dist-electron/crew/demoFixtures.js', false], ['public/icon.png', false], ['public/license-gate.html', false],
    ['.generated/.hermes-update-release-0230/hermes-desktop/index.html', false],
    ['resources/.hermes-update-release-0231/previous/index.html', false],
  ]) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'fixture');
    expect(filter(target, fs.statSync(target)), file).toBe(included);
  }
});
