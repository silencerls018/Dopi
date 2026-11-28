import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const describe = 'import sys,json; print(json.dumps(dict(implementation=sys.implementation.name,executable=sys.executable,base=getattr(sys,"_base_executable",sys.executable),prefix=sys.prefix,base_prefix=sys.base_prefix,path=sys.path)))';
type Identity = { implementation: string; executable: string; base: string; prefix: string; base_prefix: string; path: string[] };
const key = (value: string) => path.resolve(value).toLowerCase();

// CPython's Windows venv redirector drops STARTF_USESHOWWINDOW when it creates the
// real interpreter. Use its own __PYVENV_LAUNCHER__ contract, but only after proving
// the executable, environment prefix and import paths are identical. No env files change.
export async function resolveRuntimePython(python: string, env: NodeJS.ProcessEnv, signal?: AbortSignal) {
  const unchanged = { executable: python, env };
  if (process.platform !== 'win32') return unchanged;
  const cfg = [path.join(path.dirname(python), 'pyvenv.cfg'), path.join(path.dirname(python), '..', 'pyvenv.cfg')];
  if (!cfg.some(file => fs.existsSync(file))) return unchanged;
  const inspect = async (executable: string, environment: NodeJS.ProcessEnv): Promise<Identity> => {
    const result = await promisify(execFile)(executable, ['-I', '-B', '-c', describe], {
      env: environment, windowsHide: true, timeout: 10_000, maxBuffer: 512 * 1024, signal,
    });
    return JSON.parse(result.stdout.trim());
  };
  const original = await inspect(python, env);
  if (original.implementation !== 'cpython' || key(original.prefix) === key(original.base_prefix) || key(original.base) === key(python)) return unchanged;
  if (!path.isAbsolute(original.base) || !fs.existsSync(original.base)) throw new Error('配套 Python 的基础解释器不存在');
  const environment = { ...env, __PYVENV_LAUNCHER__: python };
  const direct = await inspect(original.base, environment);
  if (key(direct.executable) !== key(original.executable) || key(direct.prefix) !== key(original.prefix)
    || key(direct.base_prefix) !== key(original.base_prefix) || JSON.stringify(direct.path) !== JSON.stringify(original.path))
    throw new Error('无法在保持原 Python 环境的情况下后台启动，原环境未修改');
  return { executable: original.base, env: environment };
}
