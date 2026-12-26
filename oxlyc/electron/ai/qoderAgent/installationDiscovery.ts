import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverWindowsClientPaths, localWindowsPath } from '../clientDiscovery/windowsClients';
import { isWindowsConsoleExecutable, isWindowsDesktopExecutable } from '../clientDiscovery/pe';
import { nativeCliCandidates } from '../nativeCliDiscovery';
import type { QoderAgentEntry } from './workerLaunch';

let cached: string[] = [];
export function discoveredQoderPaths(): string[] { return [...cached]; }
export async function discoverQoderPaths(force = false): Promise<string[]> {
  cached = await discoverWindowsClientPaths('qoder', force);
  return discoveredQoderPaths();
}

const RUNTIME_RELATIVES = ["qoder-agent-sdk", "qoder-cn-agent-sdk"].map(sdk => path.join(
  "resources",
  "app.asar.unpacked",
  "node_modules",
  "@qoder-ai",
  sdk,
  "dist",
  "_worker",
  "qoder-worker-runtime.obf.mjs",
));

function defaultInstallDirs(env: NodeJS.ProcessEnv, home: string): string[] {
  const out: string[] = [];
  const assetRoot = env.QODER_WORKER_RUNTIME_ASSET_ROOT?.trim();
  if (assetRoot && path.isAbsolute(assetRoot)) {
    // The variable points at …/dist/_worker.
    out.push(path.resolve(assetRoot, '..', '..', '..', '..', '..', '..', '..', '..'));
  }
  out.push(path.join(home, '.qoder', 'bin', 'qodercli'));
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  for (const product of ['Qoder', 'Qoder CN']) out.push(path.join(local, 'Programs', product));
  return out;
}

function versionDirs(root: string): string[] {
  const dir = path.join(root, '.qoder-versions');
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory())
      .map(e => e.name).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map(name => path.join(dir, name));
  } catch { return []; }
}

function isFile(file: string): boolean {
  try { return statSync(file).isFile(); } catch { return false; }
}

function entryAt(file: string): QoderAgentEntry | null {
  const name = path.basename(file), installDir = path.dirname(file);
  if (!/^qoder(?:cli| cn)?(?:\.exe)?$/i.test(name) || !isFile(file)) return null;
  if (/^qoder(?: cn)?\.exe$/i.test(name)) {
    const runtimeScript = RUNTIME_RELATIVES.map(relative => path.join(installDir, relative)).find(isFile);
    if (runtimeScript && isWindowsDesktopExecutable(file)) return { hostExe: file, runtimeScript, installDir };
    // An IDE without a supported worker must never be launched as the CLI.
    if (runtimeScript || existsSync(path.join(installDir, 'resources', 'app.asar'))
      || existsSync(path.join(installDir, 'resources', 'app'))) return null;
  }
  if (!/^qoder(?:cli)?(?:\.exe)?$/i.test(name)) return null;
  if (/\.exe$/i.test(name) ? !isWindowsConsoleExecutable(file) : process.platform === 'win32') return null;
  return { hostExe: file, installDir };
}

function fromCandidate(candidate: string, manual = false): QoderAgentEntry | null {
  if (!path.isAbsolute(candidate) || (process.platform === 'win32' && !localWindowsPath(candidate))
    // Qoder's internal language service is also named Qoder.exe and is a console PE.
    || /[\\/]resources[\\/](?:app|app\.asar\.unpacked)[\\/]/i.test(candidate)) return null;
  if (manual) return entryAt(candidate);
  if (isFile(candidate) && !/\.ico$/i.test(candidate)) {
    const entry = entryAt(candidate);
    if (entry || !/^qoder(?: cn)?\.exe$/i.test(path.basename(candidate))) return entry;
  }
  const root = /\.(?:exe|ico)$/i.test(candidate) ? path.dirname(candidate) : candidate;
  try { if (!statSync(root).isDirectory()) return null; }
  catch { return null; }
  for (const dir of [...versionDirs(root), root]) {
    for (const relative of ['qodercli.exe', 'bin/qodercli.exe', 'bin/qodercli/qodercli.exe', 'bin/qoder.exe', 'Qoder.exe', 'Qoder CN.exe']) {
      const entry = entryAt(path.join(dir, relative));
      if (entry) return entry;
    }
  }
  return null;
}

/** Only resolve existing headless entries. A manual selection never falls back. */
export function resolveQoderAgentEntry(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  executablePath = '',
  discovered = discoveredQoderPaths(),
): QoderAgentEntry | null {
  if (executablePath) return fromCandidate(executablePath, true);
  const candidates = new Set([...discovered, ...nativeCliCandidates('qoder', env, home), ...defaultInstallDirs(env, home)]);
  for (const candidate of candidates) {
    const entry = fromCandidate(candidate);
    if (entry) return entry;
  }
  return null;
}
