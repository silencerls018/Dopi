import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { copyRuntimeDependencies } = require('./canvas-runtime-deps.cjs');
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
