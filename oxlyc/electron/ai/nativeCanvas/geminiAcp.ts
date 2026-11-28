import { spawn } from 'node:child_process';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { safeAntigravityError } from '../antigravityAgent/responseProtocol';
import { stopNativeCanvasProcess } from './processStop';

export type GeminiJson = Record<string, unknown>;
export type GeminiFrame = { jsonrpc?: string; id?: string | number; method?: string; params?: GeminiJson;
  result?: GeminiJson; error?: { code?: number; message?: string } };
export const geminiObject = (value: unknown): value is GeminiJson => !!value && typeof value === 'object' && !Array.isArray(value);

/** Official Antigravity ACP transport. It does not use the legacy Hermes proposal adapter. */
export class GeminiCanvasRpc {
  readonly child: RpcChild;
  stopped: Promise<void> = Promise.resolve();
  private closed = false;
  private sequence = 0;
  private buffer = '';
  private pending = new Map<number, { resolve(value: GeminiJson): void; reject(error: Error): void }>();
  onFrame?: (frame: GeminiFrame) => void;
  onError?: (error: Error) => void;
  constructor(bin: string, cwd: string, env: NodeJS.ProcessEnv, launch: RpcLaunch = spawn) {
    this.child = launch(bin, ['acp', '--process-per-session', '--include-default-customizations=false', '--sandbox'],
      { cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }) as RpcChild;
    this.child.stdout.setEncoding('utf8');
    // CLI diagnostics can contain account information; never forward raw stderr.
    this.child.stderr.on('data', () => undefined);
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => this.fail(error));
    this.child.on('close', () => { if (!this.closed) this.fail(new Error('Antigravity 原生进程提前退出，请检查登录或更新 CLI')); });
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let end: number;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        if (line.length > 8 * 1024 * 1024) { this.fail(new Error('Antigravity ACP 数据帧过大')); return; }
        let frame: GeminiFrame;
        try { frame = JSON.parse(line) as GeminiFrame; } catch { continue; }
        if (!geminiObject(frame) || this.closed) continue;
        const waiting = !frame.method && typeof frame.id === 'number' ? this.pending.get(frame.id) : undefined;
        if (waiting) {
          this.pending.delete(frame.id as number);
          if (frame.error) waiting.reject(safeAntigravityError(frame.error.message || '原生请求失败'));
          else waiting.resolve(frame.result || {});
        } else this.onFrame?.(frame);
      }
      if (this.buffer.length > 8 * 1024 * 1024) this.fail(new Error('Antigravity ACP 数据帧过大'));
    });
  }
  private send(frame: GeminiFrame) {
    if (this.closed) throw new Error('Antigravity 连接已关闭');
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  }
  request(method: string, params: GeminiJson): Promise<GeminiJson> {
    if (this.closed) return Promise.reject(new Error('Antigravity 连接已关闭'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.send({ id, method, params }); } catch (error) { this.fail(error); }
    });
  }
  notify(method: string, params: GeminiJson) { if (!this.closed) this.send({ method, params }); }
  respond(id: string | number, result: GeminiJson) { if (!this.closed) this.send({ id, result }); }
  respondError(id: string | number, message: string) { if (!this.closed) this.send({ id, error: { code: -32601, message } }); }
  private fail(value: unknown) {
    if (this.closed) return;
    const error = safeAntigravityError(value); this.onError?.(error); this.close(error);
  }
  close(error = new Error('Antigravity 请求已结束')) {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear(); this.stopped = stopNativeCanvasProcess(this.child); void this.stopped.catch(() => undefined);
  }
}

export function geminiAbortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('已停止'));
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
  });
}

export function geminiConfig(session: GeminiJson, id: string): GeminiJson | undefined {
  return Array.isArray(session.configOptions) ? session.configOptions.find(value => geminiObject(value) && value.id === id) : undefined;
}
export function geminiOptions(config: GeminiJson | undefined): Array<{ value: string; name: string }> {
  return Array.isArray(config?.options) ? config.options.flatMap(option => {
    if (!geminiObject(option)) return [];
    if (Array.isArray(option.options)) return geminiOptions(option);
    return typeof option.value === 'string' ? [{ value: option.value, name: typeof option.name === 'string' ? option.name : option.value }] : [];
  }) : [];
}
export const initializeGemini = (rpc: GeminiCanvasRpc) => rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {},
  clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } });

export function assertGeminiCapabilities(initialized: GeminiJson, restoring = false): GeminiJson {
  const caps = geminiObject(initialized.agentCapabilities) ? initialized.agentCapabilities : {};
  if (initialized.protocolVersion !== 1 || !geminiObject(caps.mcpCapabilities) || caps.mcpCapabilities.http !== true
    || !geminiObject(caps.promptCapabilities) || caps.promptCapabilities.embeddedContext !== true) {
    throw new Error('此 Antigravity CLI 不支持所需 ACP 画布工具和 Skill 上下文，请更新官方 CLI');
  }
  if (restoring && caps.loadSession !== true) throw new Error('此 Antigravity CLI 不支持恢复会话，原记录已保留');
  return caps;
}
