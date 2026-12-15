import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertRuntimeDependencies } from './packaging/runtime-dependencies.mjs';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

// Sandboxed preloads can require Electron, but cannot load local CommonJS modules.
// Use the same esbuild as the renderer and keep Node built-ins out of the bundle.
export async function bundlePreload(root, output) {
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
  const outfile = path.join(output, 'preload.js');
  await esbuild.build({
    entryPoints: [path.join(root, 'electron/preload.ts')],
    outfile,
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    target: 'es2022',
    external: ['electron'],
    sourcemap: fs.existsSync(outfile + '.map') ? 'linked' : false,
  });
}

// The music companion loads static HTML, outside Vite. Bundle the same QR
// renderer used by the prompt library so packaged builds can encode it locally.
async function bundleMusicQr(root, output) {
  const entry = path.join(root, 'electron/music/musicSyncQrImage.ts');
  if (!fs.existsSync(entry)) return;
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
  await esbuild.build({
    entryPoints: [entry],
    outfile: path.join(output, 'music/musicSyncQrImage.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
}

function run(script, args, cwd, env) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(script)} failed (${result.signal || result.status})`);
}

export async function renameWithRetry(source, destination, {
  rename = fs.renameSync,
  wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  attempts = 8,
} = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { rename(source, destination); return; }
    catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      if (attempt === attempts - 1) {
        throw new Error(`Electron output is in use: ${source}. Stop the app or tests using it, then retry the build. No process was terminated.`, { cause: error });
      }
      await wait(250);
    }
  }
}

/** Compile in isolation. A failed build must never replace the last usable app. */
export async function buildElectron({
  appRoot = scriptRoot,
  outputDirectory,
  sourceMap,
  environment = process.env,
  prepare = root => run(path.join(root, 'scripts/write-prompt-sync-target.mjs'), [], root, environment),
  compile = (root, output) => run(require.resolve('typescript/bin/tsc'),
    ['-p', path.join(root, 'electron/tsconfig.json'), '--outDir', output, '--noEmitOnError',
      ...(sourceMap === undefined ? [] : ['--sourceMap', String(sourceMap)])], root, environment),
  bundleGateway = (root, output) => run(path.join(root, 'scripts/build-hermes-gateway.mjs'), ['--out-dir', output], root, environment),
  verify = assertRuntimeDependencies,
} = {}) {
  const root = path.resolve(appRoot);
  const output = path.resolve(root, outputDirectory || 'dist-electron');
  const relativeOutput = path.relative(root, output);
  if (!relativeOutput || relativeOutput === '..' || relativeOutput.startsWith('..' + path.sep) || path.isAbsolute(relativeOutput))
    throw new Error('Electron output must be a subdirectory of the application root');
  const temporary = path.join(root, '.tmp');
  fs.mkdirSync(temporary, { recursive: true });
  const transaction = fs.mkdtempSync(path.join(temporary, 'electron-build-'));
  const staging = path.join(transaction, 'dist-electron');
  const backup = path.join(transaction, 'previous');
  let keepBackup = false;
  try {
    await prepare(root);
    await compile(root, staging);
    await Promise.all([bundlePreload(root, staging), bundleMusicQr(root, staging)]);
    await bundleGateway(root, staging);
    for (const entry of ['entry.js', 'main.js', 'preload.js', 'ai/hermes/officialGateway.cjs']) {
      if (!fs.statSync(path.join(staging, entry)).isFile()) throw new Error(`Electron build is missing ${entry}`);
    }
    await verify(root, staging);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    if (fs.existsSync(output)) await renameWithRetry(output, backup);
    try {
      await renameWithRetry(staging, output);
    } catch (error) {
      if (fs.existsSync(backup)) {
        try { await renameWithRetry(backup, output); }
        catch (restoreError) {
          keepBackup = true;
          throw new AggregateError([error, restoreError], `Could not restore Electron build; retained ${backup}`);
        }
      }
      throw error;
    }
    return output;
  } finally {
    if (!keepBackup) {
      try { fs.rmSync(transaction, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
      catch { console.warn(`Electron build temporary files are still in use; retained ${transaction}`); }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildElectron().then(output => console.log(`Built clean Electron output: ${output}`)).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
