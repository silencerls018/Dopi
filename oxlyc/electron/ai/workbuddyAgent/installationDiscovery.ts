import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { resolveNodeRuntime } from '../../runtime/nodeRuntime';
import { nativeCliCandidates } from '../nativeCliDiscovery';
import { discoverWindowsClientPaths, localWindowsPath } from '../clientDiscovery/windowsClients';
import { isWindowsConsoleExecutable } from '../clientDiscovery/pe';

export type WorkBuddyEntry = QoderAgentEntry;
let cached: string[] = [];
export function discoveredWorkBuddyPaths(): string[] { return [...cached]; }
export async function discoverWorkBuddyPaths(force = false): Promise<string[]> {
  cached = await discoverWindowsClientPaths('workbuddy', force);
  return discoveredWorkBuddyPaths();
}
export function readWorkBuddyInstallationHint(settingsRoot: string): string {
  try {
    const value = readJsonFile(path.join(settingsRoot, 'workbuddy-installation.json')) as { executablePath?: unknown };
    return typeof value?.executablePath === 'string' && path.isAbsolute(value.executablePath) ? value.executablePath : '';
  } catch { return ''; }
}
export function rememberWorkBuddyInstallation(settingsRoot: string, entry: WorkBuddyEntry | null): void {
  const executablePath = entry?.runtimeScript || entry?.hostExe;
  if (!executablePath || readWorkBuddyInstallationHint(settingsRoot) === executablePath) return;
  try { writeJsonFileAtomic(path.join(settingsRoot, 'workbuddy-installation.json'), { executablePath }); }
  catch { /* Discovery remains usable with read-only settings. */ }
}
export function isLegacyWorkBuddySelection(file: string): boolean {
  return /^WorkBuddy\.exe$/i.test(path.basename(file)) || /[\\/]@tencent-ai[\\/]agent-sdk[\\/]cli[\\/]/i.test(file);
}
function entryAt(file: string): WorkBuddyEntry | null {
  if (!path.isAbsolute(file) || isLegacyWorkBuddySelection(file)
    || /[\\/]resources[\\/](?:app|app\.asar\.unpacked)[\\/]/i.test(file)) return null;
  if (/^codebuddy(?:-code)?\.exe$/i.test(path.basename(file))) {
    if (isWindowsConsoleExecutable(file)) return { hostExe: file, installDir: path.dirname(file) };
    return null;
  }
  if (path.basename(file) === 'codebuddy' && path.basename(path.dirname(file)) === 'bin') {
    const installDir = path.dirname(path.dirname(file));
    try {
      if (!fs.statSync(file).isFile()) return null;
      if (JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).name === '@tencent-ai/codebuddy-code')
        return { hostExe: resolveNodeRuntime(), runtimeScript: file, installDir };
    } catch { /* A native Unix binary has no npm manifest. */ }
    if (process.platform === 'win32') return null;
    try { const fd = fs.openSync(file, 'r'); const magic = Buffer.alloc(4); try { fs.readSync(fd, magic); } finally { fs.closeSync(fd); }
      if (magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || [0xfeedfacf, 0xcffaedfe, 0xcafebabe].includes(magic.readUInt32BE())) return { hostExe: file, installDir: path.dirname(file) };
    } catch { /* Not an executable. */ }
  }
  return null;
}
function fromCandidate(candidate: string, manual = false): WorkBuddyEntry | null {
  if (!path.isAbsolute(candidate) || (process.platform === 'win32' && !localWindowsPath(candidate))) return null;
  if (manual) return entryAt(candidate);
  if (/^codebuddy(?:-code)?\.cmd$/i.test(path.basename(candidate))) {
    // Never invoke a CMD wrapper. Resolve only the official adjacent npm package.
    return entryAt(path.join(path.dirname(candidate), 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'));
  }
  if (/\.exe$/i.test(candidate)) return entryAt(candidate);
  try { if (!fs.statSync(candidate).isDirectory()) return entryAt(candidate); }
  catch { return null; }
  for (const relative of ['codebuddy.exe', 'codebuddy-code.exe', 'bin/codebuddy.exe', 'bin/codebuddy-code.exe', 'bin/codebuddy']) {
    const entry = entryAt(path.join(candidate, relative));
    if (entry) return entry;
  }
  return null;
}
export function resolveWorkBuddyEntry(executablePath = '', candidates: string[] = [], env = process.env, home = os.homedir()): WorkBuddyEntry | null {
  if (executablePath && !isLegacyWorkBuddySelection(executablePath)) return fromCandidate(executablePath, true);
  const npmBin = path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy');
  for (const file of new Set([...candidates, ...nativeCliCandidates('workbuddy', env, home), npmBin])) {
    const entry = fromCandidate(file);
    if (entry) return entry;
  }
  return null;
}
