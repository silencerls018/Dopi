import { mapPythonInvocation } from '../ai/hermes/portableRuntimeBinding';
import { Worker } from 'node:worker_threads';

export type StatusProcessResult = { code: number; stdout: string; stderr: string };
type Pending = { resolve: (result: StatusProcessResult) => void; timer: ReturnType<typeof setTimeout> };

// On Windows even asynchronous child_process.spawn synchronously calls CreateProcess.
// Keep Python startup/antivirus waits off Electron's main thread. The fixed worker
// owns only short-lived status readers; it never imports Electron or runs a model.
const source = String.raw`
const { parentPort } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const children = new Map();
parentPort.on('message', request => {
  if (request.cancel) { try { children.get(request.id)?.kill(); } catch {} return; }
  let child, timer, settled = false, bytes = 0;
  const stdout = [], stderr = [];
  const finish = (code, error) => {
    if (settled) return;
    settled = true; clearTimeout(timer); children.delete(request.id);
    parentPort.postMessage({ id: request.id, result: { code,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: error || Buffer.concat(stderr).toString('utf8') } });
  };
  try {
    child = spawn(request.command, request.args, { cwd: request.cwd, env: request.env,
      shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.set(request.id, child);
    const collect = target => chunk => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) { child.kill(); finish(-1, 'Status reader output exceeded limit'); }
      else target.push(chunk);
    };
    child.stdout.on('data', collect(stdout)); child.stderr.on('data', collect(stderr));
    timer = setTimeout(() => { child.kill(); finish(-1, 'Status reader timed out'); }, request.timeoutMs);
    child.once('error', error => finish(-1, error.message));
    child.once('close', code => finish(code ?? -1));
  } catch (error) { finish(-1, error.message); }
});
`;
let worker: Worker | undefined;
let serial = 0;
const pending = new Map<number, Pending>();

function statusWorker(): Worker {
  if (worker) return worker;
  const current = new Worker(source, { eval: true });
  worker = current;
  current.on('message', (message: { id: number; result: StatusProcessResult }) => {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id); clearTimeout(entry.timer); entry.resolve(message.result);
    if (!pending.size) current.unref();
  });
  const fail = (reason: string) => {
    if (worker !== current) return;
    worker = undefined;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer); entry.resolve({ code: -1, stdout: '', stderr: reason });
    }
    pending.clear(); current.unref();
  };
  current.on('error', error => fail(error.message));
  current.on('exit', () => fail('Status reader worker exited'));
  return current;
}

export function runStatusProcess(command: string, args: string[], options: {
  cwd?: string; env: NodeJS.ProcessEnv; timeoutMs: number;
}): Promise<StatusProcessResult> {
  return new Promise(resolve => {
    try {
      const invocation = mapPythonInvocation(command, args, options.env);
      const current = statusWorker();
      current.ref();
      const id = ++serial;
      const timer = setTimeout(() => {
        pending.delete(id);
        try { current.postMessage({ id, cancel: true }); } catch { /* Worker already exited. */ }
        resolve({ code: -1, stdout: '', stderr: 'Status reader worker timed out' });
        if (!pending.size) current.unref();
      }, options.timeoutMs + 5_000);
      pending.set(id, { resolve, timer });
      try { current.postMessage({ id, ...options, ...invocation }); }
      catch (error) {
        pending.delete(id); clearTimeout(timer);
        if (!pending.size) current.unref();
        resolve({ code: -1, stdout: '', stderr: String(error) });
      }
    } catch (error) { resolve({ code: -1, stdout: '', stderr: String(error) }); }
  });
}
