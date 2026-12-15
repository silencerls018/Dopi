import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { buildNativeWebapp, readDesktopToolchain, assertDesktopToolchain, desktopDependencyPath, prepareDesktopDependencies } from './hermes-desktop-toolchain.mjs';

const semver = createRequire(createRequire(import.meta.url).resolve('electron-builder'))('semver');
const roots = [];
function write(root, name, value) {
  const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}
function fixture(manager = 'pnpm', node = '>=26') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-toolchain-')); roots.push(root);
  write(root, 'package.json', { engines: { node, ...(manager === 'pnpm'
    ? { pnpm: '^12', npm: 'npm is refused here: run pnpm install --frozen-lockfile at the repository root' }
    : { npm: '<11.10.0 || >=11.17.0' }) } });
  write(root, 'apps/desktop/package.json', { engines: { node } });
  if (manager === 'pnpm') {
    write(root, 'pnpm-lock.yaml', 'lockfileVersion: 9'); write(root, 'pnpm-workspace.yaml', 'engineStrict: true');
    write(root, 'pm/lock.json', { packages: { pnpm: { version: '12.15.0' } } });
    write(root, 'scripts/build/node-deps.mjs', 'export function prepareNodeDependencies(options) { return options; }');
  } else write(root, 'package-lock.json', {});
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it('rebuilds a customized BOT cache from clean Webapp inputs and rejects mismatched output', async () => {
  const official = fixture(), workspace = fixture(), out = path.join(workspace, 'renderer');
  const input = 'apps/desktop/src/components/model-visibility-dialog.tsx';
  write(workspace, input, 'customized dialog');
  write(official, input, 'original dialog');
  write(workspace, 'renderer', 'previously patched bundle');
  write(official, 'scripts/build/freshness.mjs', `
    import { readFileSync } from 'node:fs';
    export const sourceHash = root => readFileSync(root + '/${input}', 'utf8');
    export const productCurrent = ({source, out, product}) =>
      product === 'webapp' && readFileSync(out, 'utf8') === sourceHash(source);
  `);
  write(official, 'apps/desktop/scripts/build-webapp.mjs', `
    import { copyFileSync } from 'node:fs';
    export const mirrorWebappInputs = (root, workspace) =>
      copyFileSync(root + '/${input}', workspace + '/${input}');
  `);
  write(official, 'scripts/build/webapp.mjs', `
    import { copyFileSync } from 'node:fs';
    export const buildWebapp = ({workspace, out}) => copyFileSync(workspace + '/${input}', out);
  `);
  await buildNativeWebapp(workspace, official, out);
  expect(fs.readFileSync(out, 'utf8')).toBe('original dialog');
  write(workspace, input, 'separate embedded view');
  await buildNativeWebapp(workspace, official, out);
  expect(fs.readFileSync(path.join(workspace, input), 'utf8')).toBe('separate embedded view');
  write(workspace, 'apps/desktop/src/embed/parent-bridge.ts', 'embedded');
  await expect(buildNativeWebapp(workspace, workspace, out)).rejects.toThrow('CLEAN_SOURCE_REQUIRED');
  const different = fixture();
  write(different, 'scripts/build/freshness.mjs', 'export const productCurrent = () => false');
  write(different, 'scripts/build/webapp.mjs', 'export const buildWebapp = () => {}');
  await expect(buildNativeWebapp(different, different, out)).rejects.toThrow('OFFICIAL_INPUT_MISMATCH');
});

it('reuses an offline installed graph without consulting a store and rejects changed inputs', async () => {
  const original = fixture();
  const kit = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-offline-')); roots.push(kit);
  const source = path.join(kit, 'desktop'); fs.renameSync(original, source);
  const files = {};
  for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json', 'apps/desktop/package.json', 'pm/lock.json']) {
    files[`desktop/${file}`] = { sha256:createHash('sha256').update(fs.readFileSync(path.join(source,file))).digest('hex') };
  }
  write(kit, 'manifest.json', { files });
  for (const name of ['vite','typescript','react']) write(source, `apps/desktop/node_modules/${name}/package.json`, {name});
  expect(await prepareDesktopDependencies(source,{env:{OXLYC_DEVKIT_ROOT:kit}})).toMatchObject({reused:true,source:'verified-offline-devkit'});
  write(source, 'pnpm-lock.yaml', 'changed');
  await expect(prepareDesktopDependencies(source,{env:{OXLYC_DEVKIT_ROOT:kit}})).rejects.toThrow('OFFLINE_DESKTOP_LOCK_CHANGED');
});

it.each(['^22.22.0 || ^24.11.0 || >=26.0.0', '>=26'])('retains the frozen npm contract for the old official Node range %s', range => {
  const plan = readDesktopToolchain(fixture('npm', range));
  expect(plan.manager).toBe('npm');
  expect(() => assertDesktopToolchain(plan, { node: '26.12.1', npm: '12.0.2' }, semver)).not.toThrow();
  expect(() => assertDesktopToolchain(plan, { node: '26.12.1', npm: '11.12.0' }, semver)).toThrow('PACKAGE_MANAGER_ENGINE_UNSUPPORTED');
});

it('accepts the official pnpm PM pin without a deleted npm lockfile and rejects a wrong tool or Node', () => {
  const root = fixture(); const plan = readDesktopToolchain(root);
  expect(fs.existsSync(path.join(root, 'package-lock.json'))).toBe(false);
  expect(plan).toMatchObject({ manager: 'pnpm', version: '12.15.0' });
  expect(() => assertDesktopToolchain(plan, { node: '26.12.1', pnpm: '12.15.0' }, semver)).not.toThrow();
  expect(() => assertDesktopToolchain(plan, { node: '24.22.2', pnpm: '12.15.0' }, semver)).toThrow('NODE_ENGINE_UNSUPPORTED');
  expect(() => assertDesktopToolchain(plan, { node: '26.12.1', pnpm: '12.14.0' }, semver)).toThrow('PNPM_VERSION_MISMATCH');
});

it('does not fall back to npm when the pnpm lock or PM pin is incomplete', () => {
  const root = fixture(); fs.rmSync(path.join(root, 'pnpm-lock.yaml'));
  expect(() => readDesktopToolchain(root)).toThrow('package-lock.json');
  write(root, 'package-lock.json', {});
  expect(() => assertDesktopToolchain(readDesktopToolchain(root), { node: '26.12.1', npm: '12.0.2' }, semver)).toThrow('PACKAGE_MANAGER_ENGINE_UNSUPPORTED');
  write(root, 'pnpm-lock.yaml', 'lockfileVersion: 9'); write(root, 'pm/lock.json', { packages: {} });
  expect(() => readDesktopToolchain(root)).toThrow('PNPM_PIN_INVALID');
});

it('enforces declared packageManager alongside the PM pin and both workspace engines', () => {
  const root = fixture();
  write(root, 'apps/desktop/package.json', { packageManager: 'pnpm@12.14.0', engines: { node: '>=26' } });
  expect(() => readDesktopToolchain(root)).toThrow('PACKAGE_MANAGER_MISMATCH');
  write(root, 'apps/desktop/package.json', { packageManager: 'pnpm@12.15.0', engines: { node: '>=28' } });
  expect(() => assertDesktopToolchain(readDesktopToolchain(root), { node: '26.12.1' }, semver)).toThrow('NODE_ENGINE_UNSUPPORTED');
});

it('resolves the Desktop workspace build tool instead of a different root tool', () => {
  const root = fixture();
  write(root, 'node_modules/vite/package.json', { name: 'vite', version: '7.0.0' });
  write(root, 'apps/desktop/node_modules/vite/package.json', { name: 'vite', version: '8.3.4' });
  expect(desktopDependencyPath(root, 'vite')).toBe(path.join(root, 'apps/desktop/node_modules/vite'));
});

it('delegates workspace preparation to the official receipt/lock API without preparing an Electron binary', async () => {
  const root = fixture(); const env = { PATH: 'isolated-tools' };
  expect(await prepareDesktopDependencies(root, { env })).toEqual({ source: root, workspaces: ['apps/desktop'], env, reuse: true, electron: false });
});
