import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
    try {
      const executable = fs.realpathSync(path.join(dir, entry));
      const runtime = path.dirname(executable);
      const manifest = JSON.parse(fs.readFileSync(path.join(runtime, 'manifest.json'), 'utf8'));
      if (manifest.schema_version !== 1 || manifest.target !== target || manifest.entrypoint !== entry
        || typeof manifest.version !== 'string' || !manifest.version
        || !fs.statSync(path.join(runtime, 'resources', 'js_app', 'cli-manifest.json')).isFile()
        || !fs.statSync(executable).isFile()) continue;
      fs.accessSync(executable, fs.constants.X_OK);
      return executable;
    } catch { /* Ignore incomplete installations and unrelated commands with the same name. */ }
  }
  return null;
}
