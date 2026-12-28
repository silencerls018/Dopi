import { spawn } from 'node:child_process';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { describeWorkBuddyFailure } from '../workbuddyAgent/workerLaunch';
import { stopNativeCanvasProcess } from './processStop';

export type WorkBuddyFrame = { jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown>;
  result?: Record<string, unknown>; error?: { message?: string; code?: number } };
const MAX_FRAME = 8 * 1024 * 1024;
const EXIT_DRAIN_MS = 2_000;

/** Native ACP transport, separate from the Hermes decision-only ACP worker. */
export class WorkBuddyCanvasRpc {
  readonly child: RpcChild;
  stopped: Promise<void> = Promise.resolve();
  private closed = false;
  private exitDrain?: ReturnType<typeof setTimeout>;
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
    this.child.stdin.on('error', error => { if (!this.exitDrain) this.fail(error); });
    this.child.on('error', error => this.fail(error));
    const processExited = () => this.fail(new Error('本机进程已退出，未收到完整回复。'));
    this.child.on('close', processExited);
    this.child.once('exit', () => {
      // stdout can deliver the final frame after exit. A descendant may also keep the
      // pipes open after the ACP process is gone, so do not wait forever for close.
      if (this.closed) this.releaseExitedPipes();
      else this.exitDrain = setTimeout(processExited, EXIT_DRAIN_MS);
    });
    const outputEnded = () => {
      if (this.exitDrain) processExited();
      else this.fail(new Error('本机连接已断开，未收到完整回复。'));
    };
    this.child.stdout.once('end', outputEnded);
    this.child.stdout.once('close', outputEnded);
    this.child.stdout.on('error', error => this.fail(error));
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
          if (frame.error) waiting.reject(Object.assign(new Error(describeWorkBuddyFailure(frame.error.message)), { code: frame.error.code }));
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
  request(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('WorkBuddy 连接已关闭'));
    const id = ++this.sequence;
    let timer: NodeJS.Timeout | undefined;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (timeoutMs !== undefined) timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error('WorkBuddy 未及时确认追加请求，请核对本轮回复'));
      }, timeoutMs);
      try { this.send({ id, method, params }); } catch (error) { this.fail(error); }
    }).finally(() => clearTimeout(timer));
  }
  async supportsSteering(timeoutMs = 1500): Promise<boolean> {
    // CodeBuddy does not advertise steer in initialize. With no session or content the
    // extension rejects invalid params (-32602); older CLIs report method not found.
    try { await this.request('session/steer', {}, timeoutMs); }
    catch (error) { return error instanceof Error && 'code' in error && error.code === -32602; }
    return false;
  }
  notify(method: string, params: Record<string, unknown>) { if (!this.closed) this.send({ method, params }); }
  respond(id: string | number, result: Record<string, unknown>) { if (!this.closed) this.send({ id, result }); }
  respondError(id: string | number, message: string) { if (!this.closed) this.send({ id, error: { message, ...{ code: -32601 } } }); }
  private fail(value: unknown) {
    if (this.closed) return;
    const error = new Error(describeWorkBuddyFailure(value));
    this.close(error);
    this.onError?.(error);
  }
  private releaseExitedPipes() {
    this.child.stdin.destroy();
    this.child.stdout.destroy();
    this.child.stderr.destroy();
  }
  close(error = new Error('WorkBuddy 请求已结束')) {
    if (this.closed) return;
    this.closed = true;
    const exited = this.exitDrain !== undefined;
    clearTimeout(this.exitDrain);
    this.exitDrain = undefined;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.stopped = stopNativeCanvasProcess(this.child);
    void this.stopped.catch(() => undefined);
    if (exited) this.releaseExitedPipes();
  }
}
