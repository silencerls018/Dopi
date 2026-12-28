import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { copyRuntimeDependencies, stageCanvasAgentRuntime } = require('./canvas-runtime-deps.cjs');
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-staged-dependencies-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function write(relative, text) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

it('copies gateway, dynamic-import, require.resolve and companion dependencies into an isolated stage', async () => {
  const names = ['gateway-runtime', 'lazy-runtime', 'sdk-cli', 'music-runtime', 'bridge-runtime'];
  for (const name of names) {
    write(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
    write(`node_modules/${name}/index.js`, `module.exports = '${name}';`);
  }
  write('stage/dist-electron/main.js', "require.resolve('sdk-cli'); import('lazy-runtime'); // require('comment-only')");
  write('stage/dist-electron/ai/hermes/officialGateway.cjs', "module.exports = require('gateway-runtime');");
  write('stage/resources/music-workbench/main.cjs', "module.exports = require('music-runtime');");
  write('stage/resources/doubao-bridge/main.mjs', "import bridge from 'bridge-runtime'; export default bridge;");
  const stage = path.join(root, 'stage');
  const dependencies = await copyRuntimeDependencies(root, stage);
  expect(Object.keys(dependencies).sort()).toEqual(names.sort());
  write('stage/package.json', JSON.stringify({ name: 'isolated-stage', dependencies }));
  const fromStage = createRequire(path.join(stage, 'package.json'));
  for (const name of names) {
    expect(fromStage.resolve(name).startsWith(path.join(stage, 'node_modules') + path.sep)).toBe(true);
    expect(fromStage(name)).toBe(name);
  }
  expect(fromStage('./dist-electron/ai/hermes/officialGateway.cjs')).toBe('gateway-runtime');
  expect(fs.existsSync(path.join(stage, 'node_modules/comment-only'))).toBe(false);
});

it('fails before packaging when a resource process dependency is unavailable', async () => {
  write('stage/dist-electron/main.js', 'module.exports = {};');
  write('stage/resources/music-workbench/main.cjs', "require('missing-companion-runtime');");
  await expect(copyRuntimeDependencies(root, path.join(root, 'stage'))).rejects.toThrow('Missing runtime dependency: missing-companion-runtime');
});

it('stages the verified Windows runtime and Doubao bridge before dependency discovery', async () => {
  const stage = path.join(root, '测试 画布');
  write('resources/hermes-native-bots/prepare_home.py', 'print("fixture")');
  write('resources/doubao-bridge/bridge.mjs', "import 'bridge-runtime';");
  write('resources/doubao-bridge/user-auth.json', 'not-for-release');
  write('node_modules/bridge-runtime/package.json', JSON.stringify({ name: 'bridge-runtime', version: '1.0.0' }));
  const staged = stageCanvasAgentRuntime(root, stage);
  expect(await copyRuntimeDependencies(root, stage)).toEqual({ 'bridge-runtime': '1.0.0' });
  expect(fs.existsSync(path.join(stage, 'resources/doubao-bridge/user-auth.json'))).toBe(false);
  expect(staged.asarUnpack).toContain('resources/hermes-native-bots/prepare_home.py');
  expect(staged.node.filter).toContain('node.exe');
  expect(staged.node.from).toBe(path.join(root, '.generated', path.basename(require('../runtime/prepare-node-runtime.cjs').directory)));
  for (const item of staged.files.filter) expect(fs.existsSync(path.join(staged.files.from, item))).toBe(true);
});

it('keeps both Qoder SDK versions and WorkBuddy without shipping their on-demand clients', async () => {
  const packages = ['@qoder-ai/qoder-agent-sdk', 'qoder-sdk-legacy', '@tencent-ai/agent-sdk'];
  write('stage/dist-electron/main.js', packages.map(name => `require('${name}');`).join('\n'));
  for (const alias of packages) {
    const name = alias === 'qoder-sdk-legacy' ? packages[0] : alias;
    const version = alias === 'qoder-sdk-legacy' ? '1.0.0' : '2.0.0';
    write(`node_modules/${alias}/package.json`, JSON.stringify({ name, version }));
    write(`node_modules/${alias}/index.js`, `module.exports = '${version}';`);
    const cli = name === '@tencent-ai/agent-sdk' ? 'cli' : 'dist/_bundled';
    write(`node_modules/${alias}/${cli}/client.exe`, 'not-for-release');
  }
  const stage = path.join(root, 'stage');
  const deps = await copyRuntimeDependencies(root, stage);
  expect(deps[packages[1]]).toBe('npm:@qoder-ai/qoder-agent-sdk@1.0.0');
  const fromStage = createRequire(path.join(stage, 'main.js'));
  expect(fromStage(packages[0])).toBe('2.0.0');
  expect(fromStage(packages[1])).toBe('1.0.0');
  for (const name of packages) {
    const cli = name === '@tencent-ai/agent-sdk' ? 'cli' : 'dist/_bundled';
    expect(fs.existsSync(path.join(stage, 'node_modules', name, cli))).toBe(false);
  }
});
