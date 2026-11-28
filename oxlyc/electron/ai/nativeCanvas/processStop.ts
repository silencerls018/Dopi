import { execFile } from 'node:child_process';
import path from 'node:path';
import type { RpcChild } from '../codexAgent/rpcClient';
import { confirmWindowsTreeStop } from './windowsProcessStop';

export class NativeCanvasProcessStopError extends Error {
  constructor() { super('无法确认原生任务的子进程已停止，请检查对应的本机智能体进程'); }
}

/** Only an app-server process spawned for this turn, and its own descendants, are targeted. */
export async function stopNativeCanvasProcess(child: RpcChild, options: {
  platform?: NodeJS.Platform; execute?: typeof execFile; killGroup?: typeof process.kill;
} = {}): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (!child.pid) { child.kill(); return; }
  if ((options.platform || process.platform) === 'win32') {
    const pid = child.pid, requestedAt = Date.now(), execute = options.execute || execFile;
    const stopped = await new Promise<boolean>(resolve => {
      execute(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, error => resolve(!error));
    });
    if (!stopped) {
      try { await confirmWindowsTreeStop(pid, requestedAt, execute); }
      catch {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        throw new NativeCanvasProcessStopError();
      }
    }
    return;
  }
  // Native app-server launches as a private POSIX process group. Ordinary text-provider launches do not.
  const kill = options.killGroup || process.kill.bind(process);
  try { kill(-child.pid, 'SIGTERM'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
  await new Promise<void>(resolve => setTimeout(resolve, 250));
  try { kill(-child.pid, 'SIGKILL'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}
