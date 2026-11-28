import path from 'node:path';

export type SimpaiProcessInfo = { ProcessId: number; ExecutablePath?: string; CommandLine?: string };
export function simpaiStopCandidates(rows: SimpaiProcessInfo[], installDir: string | undefined, trackedPid: number | undefined, discover: boolean): number[] {
  const ids = new Set<number>();
  if (trackedPid && Number.isInteger(trackedPid) && trackedPid > 0) ids.add(trackedPid);
  // Quitting Oxlyc may stop only the launcher owned by this instance, never another app's service.
  if (!discover || !installDir) return [...ids];
  const canonical = (value: string) => path.win32.normalize(value).toLowerCase();
  const root = canonical(installDir);
  const pythons = ['python.exe', 'pythonw.exe'].map(name => canonical(path.win32.join(root, 'python_embeded', name)));
  const scripts = ['entry_without_update.py', 'entry_with_update.py'].map(name => canonical(path.win32.join(root, 'SimpAI_Studio', name)));
  for (const row of rows) {
    if (!Number.isInteger(row.ProcessId) || row.ProcessId <= 0 || !row.ExecutablePath || !pythons.includes(canonical(row.ExecutablePath))) continue;
    const args = [...(row.CommandLine || '').matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
    const script = args.slice(1).find(arg => /\.py$/i.test(arg));
    if (script && scripts.includes(canonical(path.win32.resolve(root, script)))) ids.add(row.ProcessId);
  }
  return [...ids];
}
