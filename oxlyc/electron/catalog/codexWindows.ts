import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';

// Query the current user's registered, publisher-qualified package. WindowsApps
// is not enumerable by ordinary users and the versioned folder changes on update.
const storeQuery = [
  '$ErrorActionPreference = "Stop"',
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  "Get-AppxPackage -Name OpenAI.Codex | Where-Object { $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' } | Select-Object -First 1 -ExpandProperty InstallLocation",
].join('\n');

export function storeCodexPath(location: string): string | undefined {
  const root = location.trim();
  if (!/^[A-Za-z]:[\\/]/.test(root) || /[\r\n\0]/.test(root)) return;
  return path.win32.join(root, 'app', 'resources', 'codex.exe');
}

function queryStore(): Promise<string | undefined> {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const env = { ...process.env };
  delete env.PSModulePath;
  return new Promise(resolve => {
    execFile(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', storeQuery],
      { windowsHide: true, env, timeout: 4000, maxBuffer: 16 * 1024, encoding: 'utf8' },
      (error, stdout) => resolve(error ? undefined : storeCodexPath(stdout)));
  });
}

function isFile(bin: string) {
  try { return statSync(bin).isFile(); } catch { return false; }
}

function compareCliVersions(a: string, b: string): number {
  const left = a.split(/[-+]/)[0], right = b.split(/[-+]/)[0];
  const numbers = left.localeCompare(right, 'en', { numeric: true });
  if (numbers) return numbers;
  const preA = a.slice(left.length).split('+')[0], preB = b.slice(right.length).split('+')[0];
  if (!preA || !preB) return Number(!preA) - Number(!preB);
  return preA.localeCompare(preB, 'en', { numeric: true });
}

type Discovery = {
  store: typeof queryStore;
  file: typeof isFile;
  version: (bin: string) => Promise<string>;
};

/** Compare executable versions only during an active probe, never on the UI thread.
 * Synchronous callers reuse the same choice for the subsequent turn. */
export function createWindowsCodexDiscovery(deps: Discovery = {
  store: queryStore, file: isFile,
  version: async hostExe => (await import('../ai/nativeCliInstall')).readNativeCliVersion({ hostExe }, 'codex', 4000),
}) {
  let choice: { bin: string; key: string; until: number } | undefined;
  let pending: { key: string; promise: Promise<string | undefined> } | undefined;
  let storeRead: Promise<string | undefined> | undefined;
  let lastStore: string | undefined;
  const peek = () => choice && deps.file(choice.bin) ? choice.bin : undefined;
  const locateStore = () => storeRead ??= deps.store().catch(() => undefined).then(bin => {
    if (bin && deps.file(bin)) lastStore = bin;
    return lastStore && deps.file(lastStore) ? lastStore : undefined;
  }).finally(() => { storeRead = undefined; });

  async function select(local: string[], force = false) {
    const key = JSON.stringify(local);
    if (pending?.key === key) return pending.promise;
    if (!force && choice?.key === key && choice.until > Date.now() && peek()) return choice.bin;
    const promise = (async () => {
      const store = await locateStore();
      const seen = new Set<string>();
      const bins = [...local, ...(store ? [store] : [])].filter(bin => {
        const key = bin.toLowerCase();
        if (seen.has(key) || !deps.file(bin)) return false;
        seen.add(key);
        return true;
      });
      if (bins.length < 2) return bins[0];
      // The desktop client can leave many versioned exports behind. Do not
      // start an unbounded number of CLI processes during a single scan.
      let best: { bin: string; version: string } | undefined;
      for (let start = 0; start < bins.length; start += 4) {
        const versions = await Promise.all(bins.slice(start, start + 4).map(async bin => {
          try { return { bin, version: await deps.version(bin) }; } catch { return undefined; }
        }));
        for (const candidate of versions) {
          if (candidate && deps.file(candidate.bin) && (!best || compareCliVersions(candidate.version, best.version) > 0)) best = candidate;
        }
      }
      // Older wrappers may not implement --version. Preserve their original resolution order.
      return best?.bin ?? bins.find(deps.file);
    })();
    pending = { key, promise };
    try {
      const bin = await promise;
      if (pending?.promise === promise) choice = bin ? { bin, key, until: Date.now() + 5 * 60_000 } : undefined;
      return bin;
    } finally { if (pending?.promise === promise) pending = undefined; }
  }
  return { peek, select, locateStore };
}
