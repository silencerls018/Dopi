import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { findLocalCores, inspectLocalRuntime } from './localRuntimePaths';
import { localPathKey } from './localRuntimeFiles';
import { readRuntimeHints, type RuntimeHint } from './runtimeRegistry';
import { windowsRuntimeHints } from './runtimeDiscoveryWindows';

export type ExistingRuntime = { label: string; directory: string; python: string | null; layout: string; source: string; remembered?: boolean; unavailable?: boolean };
export type RuntimeDiscovery = { installations: ExistingRuntime[]; limited: boolean; scanned: number; driveCount: number };
export type RuntimeDiscoveryOptions = { home?: string; roots?: string[]; hints?: RuntimeHint[]; settings?: string; maxDirectories?: number; platformHints?: boolean };
const skip = /^(?:models?|simplemodels|input|output|outputs|temp|tmp|cache|download-cache|node_modules|custom_nodes|site-packages|python.*|\.venv|venv|env|envs|windows|\$.*|system volume information|recovery|\.git|appdata)$/i;
const container = /comfy|simpai|minimax|portable|^(?:ai|tools?|apps?|programs?|program files(?: \(x86\))?|software|stable.?diffusion|sd|软件|工具|绘画|人工智能)$/i;
const priority = (directory: string) => /comfy|simpai|minimax|portable/i.test(path.basename(directory)) ? 2 : container.test(path.basename(directory)) ? 1 : 0;

export async function discoverRuntimes(options: RuntimeDiscoveryOptions = {}): Promise<RuntimeDiscovery> {
  const home = options.home || os.homedir();
  const platform = options.platformHints === false || options.roots ? { roots: [], directories: [], incomplete: false } : await windowsRuntimeHints();
  const roots = options.roots || (platform.roots.length ? platform.roots : [path.parse(home).root]);
  const hints = options.hints || readRuntimeHints(options.settings, home);
  const result = new Map<string, ExistingRuntime>(), visited = new Set<string>();
  const limit = options.maxDirectories ?? 600;
  let scanned = 0, limited = platform.incomplete;
  const add = (selected: string, source: string, remembered = false) => {
    let found = false;
    try {
      const cores = findLocalCores(selected);
      // A Desktop base directory may keep its core in the application resources directory.
      const inputs = cores.length > 1 ? cores : [selected];
      for (const input of inputs) {
        try {
          const candidate = inspectLocalRuntime(input, undefined, hints);
          const key = localPathKey(candidate.directory);
          const packageRoot = candidate.installationRoot || candidate.directory;
          // Two backends in one package must remain individually selectable.
          const directory = findLocalCores(packageRoot).length > 1 ? candidate.directory : packageRoot;
          const entry = { label: candidate.layout, directory,
            python: candidate.python, layout: candidate.layout, source, ...(remembered ? { remembered: true } : {}) };
          if (!result.has(key) || !result.get(key)!.python && entry.python) result.set(key, { ...entry, ...(result.get(key)?.remembered ? { remembered: true, source: '已添加' } : {}) });
          found = true;
        } catch { /* A hint is not evidence of a complete installation. */ }
      }
    } catch { /* Missing, inaccessible and disconnected paths do not abort other drives. */ }
    return found;
  };
  // Known exact paths take priority over the bounded drive search, and survive arbitrary nesting.
  for (const hint of hints) {
    if (!add(hint.directory, hint.source || '已记录', hint.remembered) && hint.remembered) {
      result.set(localPathKey(hint.core || hint.directory), { directory: hint.directory, label: hint.label || '已添加环境', layout: hint.label || '本地安装', python: null, source: '已添加', remembered: true, unavailable: true });
    }
  }
  for (const directory of platform.directories) add(directory, '快捷方式 / 运行进程');
  const local = home === os.homedir() && process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const seeds = [...new Set([...roots, home, path.join(home, 'Desktop'), path.join(home, 'Documents'), path.join(local, 'Programs'),
    path.join(local, 'Comfy-Desktop')])];
  const quota = Math.max(1, Math.floor(limit / seeds.length));
  const counts = new Map<string, number>();
  const queue = seeds.map(directory => ({ directory, depth: 0, origin: directory }));
  while (queue.length && scanned < limit) {
    // Inspect named packages before spending a disk's budget on unrelated sibling folders.
    // Depth-zero roots still get a turn first; each origin keeps its own bounded quota.
    queue.sort((a, b) => Number(b.depth === 0) - Number(a.depth === 0) || priority(b.directory) - priority(a.directory) || a.depth - b.depth);
    const current = queue.shift()!;
    if ((counts.get(current.origin) || 0) >= quota) { limited = true; continue; }
    if (!path.isAbsolute(current.directory) || current.directory.startsWith('\\\\')) continue;
    let real: string;
    try { real = await fs.promises.realpath(current.directory); } catch { continue; }
    const key = localPathKey(real); if (visited.has(key) || real.startsWith('\\\\')) continue;
    visited.add(key); scanned++; counts.set(current.origin, (counts.get(current.origin) || 0) + 1);
    if (add(current.directory, '本地磁盘')) continue;
    if (current.depth >= 3) continue;
    try {
      const handle = await fs.promises.opendir(current.directory);
      let count = 0; const children: string[] = [];
      for await (const child of handle) {
        if (++count > 1000) { limited = true; break; }
        if (!child.isDirectory() || child.isSymbolicLink() || child.name.startsWith('.') || skip.test(child.name)) continue;
        // All immediate folders can contain a renamed package. Recurse further only in relevant containers.
        if (current.depth === 0 || container.test(child.name) || container.test(path.basename(current.directory))) {
          children.push(child.name);
        }
      }
      // Give each drive its own budget; a crowded C: cannot consume the search for E:/F:.
      children.sort((a, b) => priority(b) - priority(a) || a.localeCompare(b));
      if (children.length > quota) limited = true;
      for (const name of children.slice(0, quota)) queue.push({ directory: path.join(current.directory, name), depth: current.depth + 1, origin: current.origin });
    } catch { /* Access denied and offline drives are normal. */ }
  }
  if (queue.length) limited = true;
  return { installations: [...result.values()].sort((a, b) => a.directory.localeCompare(b.directory)), limited, scanned, driveCount: roots.length };
}

// Testable entry point with explicit home and mounted roots, independent of the developer's computer.
export async function discoverExistingRuntimes(home = os.homedir(), roots = [path.parse(home).root]): Promise<ExistingRuntime[]> {
  return (await discoverRuntimes({ home, roots, platformHints: false })).installations;
}
