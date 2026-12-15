import { spawn } from 'node:child_process';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { stopNativeCanvasProcess } from './processStop';

export type AcpJson = Record<string, unknown>;
export type AcpFrame = { jsonrpc?: string; id?: string | number; method?: string; params?: AcpJson;
  result?: AcpJson; error?: { code?: number; message?: string } };
export const isAcpObject = (value: unknown): value is AcpJson => !!value && typeof value === 'object' && !Array.isArray(value);

/** JSONL transport shared by official ACP turns and the official read-only app-server metadata API. */
export class AcpRpc {
  readonly child: RpcChild;
  stopped: Promise<void> = Promise.resolve();
  private closed = false;
  private sequence = 0;
  private buffer = '';
  private pending = new Map<number, { resolve(value: AcpJson): void; reject(error: Error): void }>();
  onFrame?: (frame: AcpFrame) => void;
  onError?: (error: Error) => void;
  constructor(bin: string, cwd: string, args: string[], env: NodeJS.ProcessEnv, private readonly label: string, private readonly formatError: (error: unknown) => Error, launch: RpcLaunch = spawn,
    private readonly wire: 'jsonrpc' | 'zcode' = 'jsonrpc') {
    this.child = launch(bin, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'] }) as RpcChild;
    this.child.stdout.setEncoding('utf8');
    // Diagnostics may contain account data. Only structured RPC errors are surfaced, after redaction.
    this.child.stderr.on('data', () => undefined);
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => this.fail(error));
    this.child.on('close', () => { if (!this.closed) this.fail(new Error(this.label + " 原生进程提前退出，请检查版本、登录和本机沙箱初始化")); });
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk; let end: number;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        if (line.length > 8 * 1024 * 1024) { this.fail(new Error(this.label + " ACP 数据帧过大")); return; }
        let frame: AcpFrame;
        try { frame = JSON.parse(line) as AcpFrame; }
        catch {
          if (this.wire === 'zcode' && line.trim()) { this.fail(new Error('ZCode 返回了无法解析的消息，请检查本机版本')); return; }
          continue;
        }
        if (!isAcpObject(frame) || this.closed) continue;
        const waiting = !frame.method && typeof frame.id === 'number' ? this.pending.get(frame.id) : undefined;
        if (waiting) {
          this.pending.delete(frame.id as number);
          if (frame.error) waiting.reject(this.formatError(frame.error.message || '原生请求失败'));
          else waiting.resolve(frame.result || {});
        } else this.onFrame?.(frame);
      }
      if (this.buffer.length > 8 * 1024 * 1024) this.fail(new Error(this.label + " ACP 数据帧过大"));
    });
  }
  private send(frame: AcpFrame) {
    if (this.closed) throw new Error(this.label + " 连接已关闭");
    this.child.stdin.write(JSON.stringify(this.wire === 'zcode' ? frame : { jsonrpc: '2.0', ...frame }) + '\n');
  }
  request(method: string, params: AcpJson): Promise<AcpJson> {
    if (this.closed) return Promise.reject(new Error(this.label + " 连接已关闭"));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.send({ id, method, params }); } catch (error) { this.fail(error); }
    });
  }
  notify(method: string, params: AcpJson) { if (!this.closed) this.send({ method, params }); }
  respond(id: string | number, result: AcpJson) { if (!this.closed) this.send({ id, result }); }
  respondError(id: string | number, message: string) { if (!this.closed) this.send({ id, error: { code: -32601, message } }); }
  private fail(value: unknown) {
    if (this.closed) return;
    const error = this.formatError(value); this.close(error); this.onError?.(error);
  }
  close(error = new Error(this.label + " 请求已结束")) {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear(); this.stopped = stopNativeCanvasProcess(this.child); void this.stopped.catch(() => undefined);
  }
}

export function acpAbortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('已停止'));
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
  });
}
