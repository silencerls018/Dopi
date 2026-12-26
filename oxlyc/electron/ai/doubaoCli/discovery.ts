import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isClientFilename, readClientPath } from '../clientDiscovery/clientPaths';
import { discoverWindowsClientPaths } from '../clientDiscovery/windowsClients';

function inspect(file: string, target: string, entry: string): string | null {
  try {
    const executable = fs.realpathSync(file);
    const runtime = path.dirname(executable);
    const metadata = path.join(runtime, 'manifest.json');
    if (fs.statSync(metadata).size > 2 * 1024 * 1024) return null;
    const manifest = JSON.parse(fs.readFileSync(metadata, 'utf8'));
    if (manifest.schema_version !== 1 || manifest.target !== target || manifest.entrypoint !== entry
      || typeof manifest.version !== 'string' || !manifest.version
      || !fs.statSync(path.join(runtime, 'resources', 'js_app', 'cli-manifest.json')).isFile()
      || !fs.statSync(executable).isFile()) return null;
    fs.accessSync(executable, fs.constants.X_OK);
    return executable;
  } catch { return null; }
}

export function inspectDoubaoCliExecutable(file: string): string | null {
  if (process.arch !== 'x64' || !isClientFilename('doubaocli', file)) return null;
  return inspect(file, 'win-x64', 'doubao.exe');
}

export async function discoverDoubaoCli(): Promise<string | null> {
  if (process.platform !== 'win32') return findDoubaoCli();
  const saved = inspectDoubaoCliExecutable(readClientPath('doubaocli'));
  if (saved) return saved;
  for (const hint of await discoverWindowsClientPaths('doubaocli')) {
    const file = isClientFilename('doubaocli', hint) ? hint : path.join(hint, 'doubao.exe');
    const valid = inspectDoubaoCliExecutable(file);
    if (valid) return valid;
  }
  return findDoubaoCli();
}

/** Both global and private-prefix npm installs use this per-user native runtime. */
export function findDoubaoCli(
  env: NodeJS.ProcessEnv = process.env, home = os.homedir(),
  platform: NodeJS.Platform = process.platform, arch = process.arch,
): string | null {
  const windows = platform === 'win32';
  const target = windows ? 'win-x64' : `${platform}-${arch}`;
  if (windows ? arch !== 'x64' : !['darwin-arm64', 'linux-x64'].includes(target)) return null;
  const entry = windows ? 'doubao.exe' : 'doubao';
  const base = windows ? env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const dirs = [path.join(base, 'doubao_cli', 'app', 'current'),
    ...(env.PATH || env.Path || '').split(windows ? ';' : ':')];
  for (const candidate of new Set(dirs)) {
    const dir = candidate.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    const executable = inspect(path.join(dir, entry), target, entry);
    if (executable) return executable;
  }
  return null;
}
