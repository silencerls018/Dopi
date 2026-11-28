import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import type { NativeDecision, NativeDecisionWorker } from './nativeDecisionSessions';
import type { ToolSelection } from './qoderAgent/toolBridge';
import { inactivityTimer } from './inactivityTimer';

type Child = ChildProcessByStdio<Writable, Readable, Readable>;
type Pending = { consume: (frame: Record<string, unknown>) => NativeDecision | undefined;
  progress: () => void;
  finish: (error?: Error, decision?: NativeDecision) => void };

/** Own one NDJSON process. Only a completed native turn may leave it reusable;
 * cancellation, invalid protocol and early raw proposals close it instead. */
export class NativeJsonWorker implements NativeDecisionWorker {
  private ended = false;
  private pending?: Pending;
  private buffer = '';
  private stderr = '';
  private termination: Promise<void>;
  get alive() { return !this.ended && this.options.child.exitCode === null && this.options.child.signalCode === null; }
  constructor(private options: { label: string; child: Child; encode: (prompt: string, selection: ToolSelection) => unknown;
    decode: (selection: ToolSelection, onText: (text: string) => void) => Pending['consume'];
    failure: (value: unknown) => Error; cleanup?: () => void;
    isProgress?: (frame: Record<string, unknown>) => boolean }) {
    const child = options.child;
    this.termination = new Promise(resolve => child.once('close', () => { options.cleanup?.(); resolve(); }));
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
        this.consume(line);
      }
      if (this.buffer.length > 8 * 1024 * 1024) this.fail(new Error(`${options.label} 返回的数据帧过大`));
    });
    child.stderr.on('data', (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-4000); });
    child.stdin.on('error', error => this.fail(options.failure(error)));
    child.on('error', error => this.fail(options.failure(error)));
    child.on('close', code => {
      if (this.buffer.trim()) this.consume(this.buffer);
      this.buffer = ''; this.ended = true;
      this.pending?.finish(options.failure(this.stderr || `CLI 未返回完整结果（退出码 ${String(code)}）`));
    });
  }
  private consume(line: string) {
    if (!this.pending || !line.trim()) return;
    if (line.length > 8 * 1024 * 1024) { this.fail(new Error(`${this.options.label} 返回的数据帧过大`)); return; }
    let frame: Record<string, unknown>;
    try { frame = JSON.parse(line); } catch { return; }
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) { this.fail(new Error(`${this.options.label} 返回了无效数据帧`)); return; }
    try {
      if (this.options.isProgress?.(frame)) this.pending.progress();
      const decision = this.pending.consume(frame);
      if (decision) this.pending?.finish(undefined, decision);
    } catch (error) { this.fail(error instanceof Error ? error : this.options.failure(error)); }
  }
  private fail(error: Error) {
    this.pending?.finish(error);
    void this.close();
  }
  async close() {
    if (!this.ended) {
      this.ended = true;
      this.pending?.finish(new Error(`${this.options.label} 会话已关闭`));
      const child = this.options.child;
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.termination, new Promise<void>(resolve => { timer = setTimeout(resolve, 1000); })]);
    clearTimeout(timer);
  }
  run(prompt: string, selection: ToolSelection, onText: (text: string) => void,
    signal: AbortSignal, timeoutMs: number): Promise<NativeDecision> {
    if (!this.alive || signal.aborted) return Promise.reject(new Error(signal.aborted ? '已取消' : `${this.options.label} 会话已关闭`));
    if (this.pending) return Promise.reject(new Error(`${this.options.label} 会话已有请求正在执行`));
    return new Promise((resolve, reject) => {
      let settled = false;
      const abort = () => this.fail(new Error('已取消'));
      const timer = inactivityTimer(timeoutMs, () => this.fail(new Error(`${this.options.label} 本轮响应超时：连续没有有效进展`)));
      const pending: Pending = { progress: timer.progress,
        consume: this.options.decode(selection, text => { if (text.length) timer.progress(); onText(text); }), finish: (error, decision) => {
        if (settled) return;
        settled = true;
        timer.clear(); signal.removeEventListener('abort', abort);
        if (this.pending === pending) this.pending = undefined;
        if (error) reject(error);
        else {
          if (!decision!.reusable) void this.close();
          resolve(decision!);
        }
      } };
      this.pending = pending;
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      try { this.options.child.stdin.write(JSON.stringify(this.options.encode(prompt, selection)) + '\n'); }
      catch (error) { this.fail(this.options.failure(error)); }
    });
  }
}
