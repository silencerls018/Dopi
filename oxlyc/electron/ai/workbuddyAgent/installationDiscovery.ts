import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { resolveNodeRuntime } from '../../runtime/nodeRuntime';
import { nativeCliCandidates } from '../nativeCliDiscovery';

export type WorkBuddyEntry = QoderAgentEntry;
export function discoveredWorkBuddyPaths(): string[] { return nativeCliCandidates('workbuddy'); }
export async function discoverWorkBuddyPaths(_force = false): Promise<string[]> { return discoveredWorkBuddyPaths(); }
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
export function normalizeWorkBuddyCandidates(values: unknown[]): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && !!value.trim())
    .map(value => value.trim().replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, ''))
    .filter(value => path.isAbsolute(value)))];
}
export function isLegacyWorkBuddySelection(file: string): boolean {
  return /^WorkBuddy\.exe$/i.test(path.basename(file)) || /[\\/]@tencent-ai[\\/]agent-sdk[\\/]cli[\\/]/i.test(file);
}
function entryAt(file: string): WorkBuddyEntry | null {
  if (!path.isAbsolute(file) || !fs.existsSync(file) || isLegacyWorkBuddySelection(file)) return null;
  if (/^codebuddy(?:-code)?\.exe$/i.test(path.basename(file))) return { hostExe: file, installDir: path.dirname(file) };
  if (path.basename(file) === 'codebuddy' && path.basename(path.dirname(file)) === 'bin') {
    const installDir = path.dirname(path.dirname(file));
    try {
      if (JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).name === '@tencent-ai/codebuddy-code')
        return { hostExe: resolveNodeRuntime(), runtimeScript: file, installDir };
    } catch { /* A native Unix binary has no npm manifest. */ }
    try { const fd = fs.openSync(file, 'r'); const magic = Buffer.alloc(4); try { fs.readSync(fd, magic); } finally { fs.closeSync(fd); }
      if (magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || [0xfeedfacf, 0xcffaedfe, 0xcafebabe].includes(magic.readUInt32BE())) return { hostExe: file, installDir: path.dirname(file) };
    } catch { /* Not an executable. */ }
  }
  return null;
}
export function resolveWorkBuddyEntry(executablePath = '', candidates: string[] = [], env = process.env, home = os.homedir()): WorkBuddyEntry | null {
  if (executablePath && !isLegacyWorkBuddySelection(executablePath)) return entryAt(executablePath);
  const npmBin = path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy');
  for (const file of [...candidates, ...nativeCliCandidates('workbuddy', env, home), npmBin]) {
    const entry = entryAt(file) || (/\.cmd$/i.test(file) ? entryAt(path.join(path.dirname(file), 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy')) : null);
    if (entry) return entry;
  }
  return null;
}
