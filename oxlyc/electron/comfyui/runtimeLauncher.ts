import { uiText } from '../i18n/uiText'
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { probeRuntime, runtimeEnvironment } from './runtimeProcess';
import type { RuntimeState } from './runtimeContract';
import { reserveRuntimePort } from './runtimePortLease';
import { writeJsonFileAtomic } from '../jsonFile';
import { resolveRuntimePython } from './runtimePython';

export type LaunchSpec = { root: string; directory: string; python: string; port: number; executable?: string; ownerPid?: number; extraArgs?: string[]; database?: boolean; sourceDirectory?: string; sourcePython?: string };
export function startupFailureMessage(logPath: string): string {
  let tail = '';
  try {
    const fd = fs.openSync(logPath, 'r');
    try { const size = fs.fstatSync(fd).size, buffer = Buffer.alloc(Math.min(size, 64 * 1024)); fs.readSync(fd, buffer, 0, buffer.length, Math.max(0, size - buffer.length)); tail = buffer.toString('utf8').split('[Oxlyc launch]').at(-1)!; }
    finally { fs.closeSync(fd); }
  } catch { /* Keep the log location when the error cannot be read. */ }
  const missing = /ModuleNotFoundError: No module named ['"]([\w.]+)['"]/.exec(tail)?.[1];
  return missing ? `配套 Python 缺少模块 ${missing}。请使用该安装包的更新或修复功能配齐依赖，或切换其他环境。详情见 ${logPath}` : `后端启动失败，详情见 ${logPath}`;
}
async function stopStartupChild(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null) return;
  // A Windows venv launcher starts the base Python as a child. Stop only this owned tree,
  // otherwise cancelling the launcher leaves its backend running and occupying the GPU/port.
  if (process.platform === 'win32') {
    try {
      await promisify(execFile)(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 });
      return;
    } catch { /* It may have exited between the check and taskkill. */ }
  }
  child.kill();
}
export function matchesLaunch(spec: Pick<LaunchSpec, 'root' | 'directory'>, argv: string[]): boolean {
  const same = (a: string, b: string) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
  const index = argv.indexOf('--base-directory');
  return index >= 0 && typeof argv[index + 1] === 'string' && same(argv[index + 1], path.join(spec.root, 'data'))
    && argv.some(arg => same(arg, path.join(spec.directory, 'main.py')));
}
export async function launchComfyRuntime(spec: LaunchSpec, signal: AbortSignal, update: (state: RuntimeState) => void): Promise<number> {
  const lease = await reserveRuntimePort(spec.port);
  try { await launchAtPort({ ...spec, port: lease.port }, signal, update); return lease.port; }
  finally { lease.release(); }
}
async function launchAtPort(spec: LaunchSpec, signal: AbortSignal, update: (state: RuntimeState) => void): Promise<void> {
  const { root, directory, python, port } = spec, data = path.join(root, 'data');
  const logPath = path.join(root, 'backend.log'), baseUrl = `http://127.0.0.1:${port}`;
  for (const name of ['models', 'custom_nodes', 'input', 'output', 'temp', 'user', 'cache']) fs.mkdirSync(path.join(data, name), { recursive: true });
  const args = ['-B', '-s', path.join(directory, 'main.py'), '--listen', '127.0.0.1', '--port', String(port), '--base-directory', data,
    '--input-directory', path.join(data, 'input'), '--output-directory', path.join(data, 'output'), '--user-directory', path.join(data, 'user'),
    '--temp-directory', path.join(data, 'temp')];
  if (spec.database !== false) args.push('--database-url', 'sqlite:///' + path.join(data, 'user', 'comfyui.db').replace(/\\/g, '/'));
  args.push(...spec.extraArgs || []);
  fs.appendFileSync(logPath, '\n[Oxlyc launch] ' + JSON.stringify({ time: new Date().toISOString(), python, directory, args }) + '\n');
  const launch = await resolveRuntimePython(python, { ...runtimeEnvironment(root, python), PYTHONDONTWRITEBYTECODE: '1' }, signal);
  signal.throwIfAborted();
  const fd = fs.openSync(logPath, 'a');
  // No shell or original launcher: only Python + main.py. The working directory and all writable data are ours.
  const child = spawn(launch.executable, args, { cwd: root, env: launch.env, windowsHide: true, detached: true, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  let failure: Error | undefined; child.on('error', error => { failure = error; });
  update({ phase: 'starting', message: uiText('startingComfyuiInitialLoadingMayTakeAFew'), root, baseUrl, logPath });
  try {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (failure) throw failure;
      if (child.exitCode !== null) throw new Error(startupFailureMessage(logPath));
      const stats = await probeRuntime(baseUrl);
      if (stats && matchesLaunch(spec, stats.argv)) {
        const info = await fetch(baseUrl + '/object_info', { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) }).then(response => response.json()) as Record<string, unknown>;
        if (!info.EmptyImage || !info.SaveImage || !info.LoadImage) throw new Error('后端核心节点不完整，未启用此环境');
        signal.throwIfAborted();
        writeJsonFileAtomic(path.join(root, 'runtime-process.json'), { root, directory, python, port, executable: launch.executable, ownerPid: process.pid,
          extraArgs: spec.extraArgs || [], database: spec.database !== false, sourceDirectory: spec.sourceDirectory, sourcePython: spec.sourcePython });
        child.unref();
        update({ phase: 'ready', message: uiText('comfyuiReady', { value1: stats.version }), root, baseUrl, logPath }); return;
      }
      await delay(800, undefined, { signal });
    }
    throw new Error(`后端启动超时，请查看 ${logPath}`);
  } catch (error) { await stopStartupChild(child); throw error; }
}
