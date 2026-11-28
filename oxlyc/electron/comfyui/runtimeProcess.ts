import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { RuntimeInstalled, RuntimeTarget } from './runtimeContract';
import { chooseRuntimeTarget } from './runtimeManifest';

export async function inspectHardware(): Promise<{ recommended: RuntimeTarget; hardware: string }> {
  const exec = promisify(execFile);
  try {
    const result = await exec('nvidia-smi', ['--query-gpu=name,compute_cap,driver_version', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 4000 });
    const gpus = result.stdout.trim().split('\n').map(line => { const [name, compute, driver] = line.split(','); return { name: name.trim(), compute: Number(compute), driver: Number.parseFloat(driver) }; });
    return { recommended: chooseRuntimeTarget(gpus), hardware: gpus.map(gpu => `${gpu.name} · 驱动 ${gpu.driver}`).join(' / ') };
  } catch { /* No NVIDIA utility: inspect adapters without changing any system settings. */ }
  try {
    const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_VideoController).Name -join " / "'], { windowsHide: true, timeout: 6000 });
    const hardware = result.stdout.trim();
    return { hardware, recommended: chooseRuntimeTarget([{ name: hardware, compute: 0, driver: 0 }]) };
  } catch { return { hardware: '未识别显卡，可选择 CPU 或手动选择适配包', recommended: 'cpu' }; }
}
export function runtimeEnvironment(root: string, python: string, inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...inherited };
  delete env.__PYVENV_LAUNCHER__;
  // process.env is case-insensitive on Windows, but spreading it creates an ordinary case-sensitive object.
  // Keep one PATH key: duplicate Path/PATH entries otherwise discard tools such as Git and FFmpeg at spawn.
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path');
  const inheritedPath = pathKey ? env[pathKey] || '' : '';
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  for (const key of Object.keys(env)) if (/^(PYTHON|PIP_|VIRTUAL_ENV|CONDA|HUB_|MINIMAX_|COMFY)/i.test(key)) delete env[key];
  return { ...env, PATH: [path.dirname(python), path.join(path.dirname(python), 'Scripts'), inheritedPath].join(path.delimiter),
    PYTHONNOUSERSITE: '1', PYTHONUNBUFFERED: '1', PIP_CONFIG_FILE: 'NUL', PIP_DISABLE_PIP_VERSION_CHECK: '1',
    HF_HOME: path.join(root, 'data', 'cache', 'huggingface'), TORCH_HOME: path.join(root, 'data', 'cache', 'torch'),
    XDG_CACHE_HOME: path.join(root, 'data', 'cache'), TEMP: path.join(root, 'data', 'temp'), TMP: path.join(root, 'data', 'temp'),
  };
}
export function runInstallerCommand(executable: string, args: string[], root: string, cwd: string, log: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const fd = fs.openSync(log, 'a');
    const child = spawn(executable, args, { cwd, env: runtimeEnvironment(root, executable), windowsHide: true, stdio: ['ignore', fd, fd], signal });
    fs.closeSync(fd);
    const timer = setTimeout(() => child.kill(), 20 * 60_000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`环境安装失败（退出码 ${code}），详情见 ${log}`)); });
  });
}
export async function probeRuntime(baseUrl: string): Promise<{ version: string; argv: string[] } | null> {
  try {
    const response = await fetch(baseUrl + '/system_stats', { signal: AbortSignal.timeout(1800), redirect: 'error' });
    if (!response.ok) return null;
    const value = await response.json() as { system?: { comfyui_version?: string; argv?: string[] }; devices?: unknown[] };
    if (!value.system?.comfyui_version || !Array.isArray(value.devices)) return null;
    return { version: value.system.comfyui_version, argv: value.system.argv || [] };
  } catch { return null; }
}
export function matchesRuntime(record: RuntimeInstalled, argv: string[]): boolean {
  const index = argv.indexOf('--base-directory');
  const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  return index >= 0 && typeof argv[index + 1] === 'string' && same(argv[index + 1], path.join(record.root, 'data'))
    && argv.some(arg => same(arg, path.join(record.root, 'r', record.release, 'comfyui-backend', 'ComfyUI', 'main.py')));
}
export async function freePort(preferred = 28188): Promise<number> {
  for (let port = preferred; port < preferred + 40; port++) {
    const free = await new Promise<boolean>(resolve => { const server = net.createServer(); server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => server.close(() => resolve(true))); });
    if (free) return port;
  }
  throw new Error('ComfyUI 独立端口暂不可用');
}
