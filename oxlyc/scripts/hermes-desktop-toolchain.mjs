import { existsSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

// Verify the native renderer against Hermes' own source and output receipt. This
// cache is separate from the Desktop workspace adapted for Dopi's management UI.
export async function buildNativeWebapp(source, official, out) {
  if (source === official && existsSync(resolve(source, 'apps/desktop/src/embed/parent-bridge.ts'))) {
    throw Error('HERMES_WEBAPP_CLEAN_SOURCE_REQUIRED');
  }
  const upstream = name => import(pathToFileURL(resolve(official, name)));
  const { productCurrent, sourceHash } = await upstream('scripts/build/freshness.mjs');
  const product = { source: official, product: 'webapp', out };
  if (productCurrent(product)) return;
  if (official !== source && sourceHash(source, 'webapp') !== sourceHash(official, 'webapp')) {
    const { mirrorWebappInputs } = await upstream('apps/desktop/scripts/build-webapp.mjs');
    mirrorWebappInputs(official, source);
  }
  const { buildWebapp } = await upstream('scripts/build/webapp.mjs');
  await buildWebapp({ source, workspace: source, out });
  if (!productCurrent(product)) throw Error('HERMES_WEBAPP_OFFICIAL_INPUT_MISMATCH');
}

// Only the two upstream install contracts are supported. The PM pin is the
// authority for newer releases, which deliberately omit packageManager.
export function readDesktopToolchain(source) {
  const root = readJson(resolve(source, 'package.json'));
  const desktop = readJson(resolve(source, 'apps/desktop/package.json'));
  const manifests = [root, desktop];
  const pnpm = existsSync(resolve(source, 'pnpm-lock.yaml'));
  const manager = pnpm ? 'pnpm' : 'npm';
  const required = pnpm
    ? ['pnpm-workspace.yaml', 'pm/lock.json', 'scripts/build/node-deps.mjs']
    : ['package-lock.json'];
  for (const file of required) if (!existsSync(resolve(source, file))) throw Error(`OFFICIAL_SOURCE_INCOMPLETE: ${file}`);
  const version = pnpm ? readJson(resolve(source, 'pm/lock.json')).packages?.pnpm?.version : undefined;
  if (pnpm && (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))) throw Error('OFFICIAL_PNPM_PIN_INVALID');
  const nodeRanges = manifests.map(manifest => manifest.engines?.node);
  if (nodeRanges.some(range => typeof range !== 'string' || !range.trim())) throw Error('OFFICIAL_NODE_ENGINE_MISSING');
  const managerRanges = manifests.map(manifest => manifest.engines?.[manager]).filter(range => range !== undefined);
  if (!managerRanges.length) throw Error('OFFICIAL_PACKAGE_MANAGER_ENGINE_MISSING');
  const declaredManagers = manifests.map(manifest => manifest.packageManager).filter(value => value !== undefined);
  for (const declaration of declaredManagers) {
    const match = /^(npm|pnpm)@(\d+\.\d+\.\d+)(?:\+sha(?:224|256|384|512)\.[a-f0-9]+)?$/.exec(declaration);
    if (!match || match[1] !== manager || (version && match[2] !== version)) throw Error('OFFICIAL_PACKAGE_MANAGER_MISMATCH');
  }
  return { manager, version, nodeRanges, managerRanges, declaredManagers };
}

export function assertDesktopToolchain(plan, versions, semver) {
  for (const range of plan.nodeRanges) {
    if (!semver.validRange(range) || !semver.satisfies(versions.node, range)) throw Error(`OFFICIAL_NODE_ENGINE_UNSUPPORTED: ${range} (found ${versions.node})`);
  }
  const version = plan.manager === 'pnpm' ? (versions.pnpm ?? plan.version) : versions.npm;
  if (plan.version && version !== plan.version) throw Error(`OFFICIAL_PNPM_VERSION_MISMATCH: expected ${plan.version}`);
  for (const range of plan.managerRanges) {
    if (typeof range !== 'string' || !semver.validRange(range) || !semver.satisfies(version, range)) throw Error(`OFFICIAL_PACKAGE_MANAGER_ENGINE_UNSUPPORTED: ${plan.manager} ${range}`);
  }
  for (const declaration of plan.declaredManagers) {
    if (declaration.split('@')[1].split('+')[0] !== version) throw Error('OFFICIAL_PACKAGE_MANAGER_MISMATCH');
  }
}

// pnpm links Desktop's build dependencies beside that workspace. npm's hoisted
// layout resolves through the same normal Node resolution without a fallback shim.
export function desktopDependencyPath(source, name) {
  return dirname(createRequire(resolve(source, 'apps/desktop/package.json')).resolve(`${name}/package.json`));
}

export async function prepareDesktopDependencies(source, { env = process.env, reuse = true } = {}) {
  // A devkit already contains the frozen installed graph. pnpm's upstream
  // receipt also hashes transient npm lifecycle variables, causing otherwise
  // identical relocated trees to reinstall from the original machine's store.
  const kit = env.OXLYC_DEVKIT_ROOT;
  if (kit && realpathSync(source) === realpathSync(resolve(kit, 'desktop'))) {
    const manifest = readJson(resolve(kit, 'manifest.json'));
    for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json', 'apps/desktop/package.json', 'pm/lock.json']) {
      const digest = createHash('sha256').update(readFileSync(resolve(source, file))).digest('hex');
      if (digest !== manifest.files[`desktop/${file}`]?.sha256) throw Error(`OFFLINE_DESKTOP_LOCK_CHANGED: ${file}`);
    }
    for (const name of ['vite', 'typescript', 'react']) desktopDependencyPath(source, name);
    return { reused: true, source: 'verified-offline-devkit' };
  }
  const { prepareNodeDependencies } = await import(pathToFileURL(resolve(source, 'scripts/build/node-deps.mjs')));
  return prepareNodeDependencies({ source, workspaces: ['apps/desktop'], env, reuse, electron: false });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, requestFile] = process.argv.slice(2);
  if (mode === 'prepare-deps') {
    await prepareDesktopDependencies(resolve(requestFile));
  } else if (mode === 'webapp') {
    const source = resolve(requestFile);
    const official = process.argv[4] && existsSync(resolve(process.argv[4], 'apps/desktop/package.json'))
      ? resolve(process.argv[4]) : source;
    const out = resolve(process.argv[5] || resolve(source, 'apps/desktop/dist-webapp'));
    await buildNativeWebapp(source, official, out);
  } else {
  const request = readJson(requestFile);
  const source = resolve(request.root, request.repo);
  const plan = readDesktopToolchain(source);
  const npmRequire = createRequire(request.npm);
  const versions = { node: process.versions.node, npm: npmRequire('../package.json').version, pnpm: request.pnpmVersion };
  assertDesktopToolchain(plan, versions, npmRequire('semver'));
  if (mode === 'plan') {
    writeFileSync(resolve(request.root, '.official-build/desktop-toolchain.json'), JSON.stringify(plan));
  } else if (mode === 'install' && plan.manager === 'pnpm') {
    await prepareDesktopDependencies(source);
  } else if (mode === 'vite') {
    process.argv = [process.execPath, resolve(desktopDependencyPath(source, 'vite'), 'bin/vite.js'),
      'build', '--outDir', resolve(request.root, request.desktop), '--emptyOutDir'];
    await import(pathToFileURL(process.argv[1]));
  } else throw Error('Unsupported official desktop toolchain action');
  }
}
