import { spawn } from 'node:child_process';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { describeWorkBuddyFailure } from '../workbuddyAgent/workerLaunch';
import { stopNativeCanvasProcess } from './processStop';

export type WorkBuddyFrame = { jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown>;
  result?: Record<string, unknown>; error?: { message?: string } };
const MAX_FRAME = 8 * 1024 * 1024;

/** Native ACP transport, separate from the Hermes decision-only ACP worker. */
export class WorkBuddyCanvasRpc {
  readonly child: RpcChild;
  stopped: Promise<void> = Promise.resolve();
  private closed = false;
  private sequence = 0;
  private buffer = '';
  private pending = new Map<number, { resolve(value: Record<string, unknown>): void; reject(error: Error): void }>();
  onFrame?: (frame: WorkBuddyFrame) => void;
  onError?: (error: Error) => void;
  constructor(bin: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, launch: RpcLaunch = spawn) {
    this.child = launch(bin, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }) as RpcChild;
    this.child.stdout.setEncoding('utf8');
    // CLI diagnostics can contain account data. Never send raw stderr to the UI.
    this.child.stderr.on('data', () => undefined);
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => this.fail(error));
    this.child.on('close', () => { if (!this.closed) this.fail(new Error('原生进程提前退出，请检查 WorkBuddy 登录或更新 CLI')); });
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let end: number;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        if (line.length > MAX_FRAME) { this.fail(new Error('原生 ACP 数据帧过大')); return; }
        let frame: WorkBuddyFrame;
        try { frame = JSON.parse(line) as WorkBuddyFrame; } catch { continue; }
        if (!frame || typeof frame !== 'object' || this.closed) continue;
        const waiting = !frame.method && typeof frame.id === 'number' ? this.pending.get(frame.id) : undefined;
        if (waiting) {
          this.pending.delete(frame.id as number);
          if (frame.error) waiting.reject(new Error(describeWorkBuddyFailure(frame.error.message)));
          else waiting.resolve(frame.result || {});
        } else this.onFrame?.(frame);
      }
      if (this.buffer.length > MAX_FRAME) this.fail(new Error('原生 ACP 数据帧过大'));
    });
  }
  private send(frame: WorkBuddyFrame) {
    if (this.closed) throw new Error('WorkBuddy 连接已关闭');
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  }
  request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('WorkBuddy 连接已关闭'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.send({ id, method, params }); } catch (error) { this.fail(error); }
    });
  }
  notify(method: string, params: Record<string, unknown>) { if (!this.closed) this.send({ method, params }); }
  respond(id: string | number, result: Record<string, unknown>) { if (!this.closed) this.send({ id, result }); }
  respondError(id: string | number, message: string) { if (!this.closed) this.send({ id, error: { message, ...{ code: -32601 } } }); }
  private fail(value: unknown) {
    if (this.closed) return;
    const error = new Error(describeWorkBuddyFailure(value));
    this.onError?.(error);
    this.close(error);
  }
  close(error = new Error('WorkBuddy 请求已结束')) {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.stopped = stopNativeCanvasProcess(this.child);
    void this.stopped.catch(() => undefined);
  }
}
