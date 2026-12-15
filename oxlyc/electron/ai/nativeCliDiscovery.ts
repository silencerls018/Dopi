import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type NativeCliProvider = 'workbuddy' | 'qoder' | 'codex' | 'antigravity';

/** Read-only discovery. Merely opening settings must never install a client. */
export function nativeCliCandidates(provider: NativeCliProvider, env: NodeJS.ProcessEnv = process.env,
  home = os.homedir(), platform: NodeJS.Platform = process.platform, firstOnPathOnly = false): string[] {
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const names = { workbuddy: ['codebuddy', 'codebuddy-code'], qoder: ['qodercli', 'qoder'], codex: ['codex'], antigravity: ['agy'] }[provider];
  const known = platform === 'win32' ? {
    workbuddy: [path.join(local, 'codebuddy', 'bin', 'codebuddy.exe')],
    qoder: [path.join(home, '.qoder', 'bin', 'qodercli', 'qodercli.exe'), path.join(home, '.qoder', 'bin', 'qodercli.exe'),
      path.join(home, '.qoder', 'bin', 'qoder.exe'), path.join(local, 'Programs', 'Qoder', 'bin', 'qoder.exe')],
    codex: [path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')],
    antigravity: [path.join(local, 'agy', 'bin', 'agy.exe')],
  }[provider] : names.flatMap(name => [path.join(home, '.local', 'bin', name), path.join(home, '.qoder', 'bin', name),
    path.join('/usr/local/bin', name), path.join('/opt/homebrew/bin', name)]);
  const onPath = (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean)
    .flatMap(dir => names.flatMap(name => (platform === 'win32' ? ['.exe', '.cmd'] : ['']).map(ext => path.join(dir.replace(/^"|"$/g, ''), name + ext))));
  const available = (file: string) => {
    try { return path.isAbsolute(file) && fs.statSync(file).isFile(); } catch { return false; }
  };
  const paths = firstOnPathOnly ? [onPath.find(available)].filter((file): file is string => !!file) : onPath;
  return [...new Set([...known, ...paths])].filter(available);
}
