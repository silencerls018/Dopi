import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildElectron, renameWithRetry } from './build-electron.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-clean-electron-'));
  fs.mkdirSync(path.join(root, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: {} }));
  const { exclude } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'electron/tsconfig.json'), 'utf8'));
  fs.writeFileSync(path.join(root, 'electron/tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'CommonJS', strict: true, types: [], rootDir: '.', sourceMap: true },
    include: ['**/*.ts'], exclude,
  }));
  for (const name of ['entry', 'main', 'preload']) {
    fs.writeFileSync(path.join(root, `electron/${name}.ts`), `export const ${name} = 'original';`);
  }
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function options(extra = {}) {
  return {
    appRoot: root,
    prepare() {},
    bundleGateway(_root, output) {
      fs.mkdirSync(path.join(output, 'ai/hermes'), { recursive: true });
      fs.writeFileSync(path.join(output, 'ai/hermes/officialGateway.cjs'), 'module.exports = {};');
    },
    ...extra,
  };
}

it('includes local imports in the sandboxed preload without enabling Node modules', async () => {
  fs.writeFileSync(path.join(root, 'electron/bridge.ts'), "export const message = 'sandboxed bridge';");
  fs.writeFileSync(path.join(root, 'electron/preload.ts'),
    "import { message } from './bridge'; globalThis.console.log(message);");
  const output = await buildElectron(options());
  const preload = fs.readFileSync(path.join(output, 'preload.js'), 'utf8');
  expect(preload).toContain('sandboxed bridge');
  expect(preload).not.toContain('require(');
});

it('removes deleted source outputs and excludes test support from a successful build', async () => {
  fs.writeFileSync(path.join(root, 'electron/removed.ts'), 'export const oldFeature = true;');
  fs.mkdirSync(path.join(root, 'electron/testSupport'));
  fs.writeFileSync(path.join(root, 'electron/testSupport/fake.ts'), 'this would not compile');
  fs.writeFileSync(path.join(root, 'electron/demoFixtures.ts'), 'this would not compile');
  const output = await buildElectron(options());
  expect(fs.existsSync(path.join(output, 'removed.js'))).toBe(true);
  expect(fs.existsSync(path.join(output, 'testSupport'))).toBe(false);
  expect(fs.existsSync(path.join(output, 'demoFixtures.js'))).toBe(false);
  fs.unlinkSync(path.join(root, 'electron/removed.ts'));
  await buildElectron(options());
  expect(fs.existsSync(path.join(output, 'removed.js'))).toBe(false);
  expect(fs.existsSync(path.join(output, 'removed.js.map'))).toBe(false);
  expect(fs.existsSync(path.join(output, 'main.js'))).toBe(true);
  expect(fs.readdirSync(path.join(root, '.tmp'))).toEqual([]);
}, 30_000);

it('leaves the last complete output byte-identical when compilation fails', async () => {
  const output = await buildElectron(options());
  const original = fs.readFileSync(path.join(output, 'main.js'));
  fs.writeFileSync(path.join(root, 'electron/main.ts'), 'export const main: string = 123;');
  await expect(buildElectron(options())).rejects.toThrow('tsc failed');
  expect(fs.readFileSync(path.join(output, 'main.js')).equals(original)).toBe(true);
  expect(fs.readdirSync(path.join(root, '.tmp'))).toEqual([]);
}, 30_000);

it('retains the last complete output when the gateway or dependency verification fails', async () => {
  const output = await buildElectron(options());
  const original = fs.readFileSync(path.join(output, 'main.js'));
  fs.writeFileSync(path.join(root, 'electron/main.ts'), "export const main = 'updated';");
  await expect(buildElectron(options({ bundleGateway() { throw new Error('gateway failed'); } })))
    .rejects.toThrow('gateway failed');
  expect(fs.readFileSync(path.join(output, 'main.js')).equals(original)).toBe(true);
  await expect(buildElectron(options({ verify() { throw new Error('runtime dependency missing'); } })))
    .rejects.toThrow('runtime dependency missing');
  expect(fs.readFileSync(path.join(output, 'main.js')).equals(original)).toBe(true);
  expect(fs.readdirSync(path.join(root, '.tmp'))).toEqual([]);
}, 30_000);

it('retries transient Windows locks without touching the existing directory until the rename succeeds', async () => {
  const source = path.join(root, 'existing');
  const destination = path.join(root, 'moved');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'entry.js'), 'usable');
  let calls = 0;
  await renameWithRetry(source, destination, {
    wait: async () => {},
    rename(from, to) {
      calls++;
      if (calls < 3) {
        expect(fs.readFileSync(path.join(source, 'entry.js'), 'utf8')).toBe('usable');
        throw Object.assign(new Error('locked'), { code: 'EPERM' });
      }
      fs.renameSync(from, to);
    },
  });
  expect(calls).toBe(3);
  expect(fs.readFileSync(path.join(destination, 'entry.js'), 'utf8')).toBe('usable');
});

it('reports a persistent output lock while preserving the existing files', async () => {
  const source = path.join(root, 'existing');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'entry.js'), 'usable');
  await expect(renameWithRetry(source, path.join(root, 'moved'), {
    attempts: 2, wait: async () => {},
    rename() { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); },
  })).rejects.toThrow('Stop the app or tests using it');
  expect(fs.readFileSync(path.join(source, 'entry.js'), 'utf8')).toBe('usable');
});

it('builds a clean distribution stage without replacing the developer output or leaving source maps', async () => {
  const developerOutput = await buildElectron(options());
  const developerMain = fs.readFileSync(path.join(developerOutput, 'main.js'));
  const stagedOutput = path.join(root, '.generated', 'v8-package-fixture', 'dist-electron');
  fs.mkdirSync(stagedOutput, { recursive: true });
  fs.writeFileSync(path.join(stagedOutput, 'removed.js'), 'stale output');
  fs.writeFileSync(path.join(root, 'electron/main.ts'), "export const main = 'distribution';");
  await buildElectron(options({ outputDirectory: stagedOutput, sourceMap: false }));
  expect(fs.readFileSync(path.join(stagedOutput, 'main.js'), 'utf8')).toContain('distribution');
  expect(fs.existsSync(path.join(stagedOutput, 'main.js.map'))).toBe(false);
  expect(fs.existsSync(path.join(stagedOutput, 'removed.js'))).toBe(false);
  expect(fs.existsSync(path.join(stagedOutput, 'ai/hermes/officialGateway.cjs'))).toBe(true);
  expect(fs.readFileSync(path.join(developerOutput, 'main.js')).equals(developerMain)).toBe(true);
  expect(fs.readdirSync(path.join(root, '.tmp'))).toEqual([]);
}, 30_000);

it('rejects output paths that would replace the checkout or a parent directory', async () => {
  for (const outputDirectory of [root, path.dirname(root)]) {
    await expect(buildElectron(options({ outputDirectory }))).rejects.toThrow('subdirectory');
  }
  expect(fs.existsSync(path.join(root, 'electron/main.ts'))).toBe(true);
});
