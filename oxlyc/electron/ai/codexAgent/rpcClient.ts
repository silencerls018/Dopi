import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { buildCodexSpawnEnv, buildCodexSpawnInvocation } from '../../catalog/codexCli';

export type CodexRpcFrame = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message?: string } };
export type RpcChild = ChildProcessWithoutNullStreams;
export type RpcLaunch = typeof spawn;

export function codexTextArgs(): string[] {
  return ['app-server', '-c', 'model_provider="openai"', '-c', 'forced_login_method="chatgpt"',
    '-c', 'mcp_servers={}', '-c', 'plugins={}', '-c', 'web_search="disabled"',
    '-c', 'project_doc_max_bytes=0', '-c', 'notify=[]',
    ...['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use',
      'image_generation', 'multi_agent'].flatMap(feature => ['--disable', feature])];
}

export function safeCodexError(value: unknown): Error {
  const raw = String(value instanceof Error ? value.message : value || 'Codex 未返回有效结果');
  const message = raw.replace(/^(?:Codex[：:]\s*)+/i, '').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(["']?(?:access_token|refresh_token|accessToken|refreshToken|token|apiKey)["']?\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[redacted]');
  return new Error(`Codex：${message.slice(0, 1000)}`);
}

/** model/list determines support. Thread receipts independently confirm that the
 * requested selection survived startup or resume before any inference is sent. */
export function assertCodexThreadSelection(result: Record<string, unknown>, model?: string, effort?: string) {
  const thread = result.thread as { model?: unknown; reasoningEffort?: unknown } | undefined;
  const actualModel = result.model === undefined ? thread?.model : result.model;
  const actualEffort = result.reasoningEffort === undefined ? thread?.reasoningEffort : result.reasoningEffort;
  if (model && actualModel !== undefined && actualModel !== model) {
    throw new Error('Codex 返回的模型与所选模型不一致，请刷新模型列表后重新选择。本轮未发送。');
  }
  if (effort && actualEffort !== effort) {
    throw new Error('Codex 未确认所选推理强度，请刷新模型列表或更新客户端。本轮未发送。');
  }
}

/** Public app-server protocol only. Never inspect or expose auth storage. */
export class CodexRpc {
  readonly child: RpcChild;
  readonly exited: Promise<void>;
  stopped: Promise<void> = Promise.resolve();
  private sequence = 0;
  private buffer = '';
  private closed = false;
  private pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  onFrame?: (frame: CodexRpcFrame) => void;
  onError?: (error: Error) => void;
  constructor(bin: string, cwd?: string, launch: RpcLaunch = spawn,
    private readonly options: { args?: string[]; clientName?: string; detached?: boolean; stopProcess?: (child: RpcChild) => Promise<void> } = {}) {
    const invocation = buildCodexSpawnInvocation(bin, options.args ?? codexTextArgs());
    this.child = launch(invocation.command, invocation.args, {
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      cwd, env: buildCodexSpawnEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      ...(options.detached ? { detached: true } : {}),
    }) as RpcChild;
    this.exited = new Promise(resolve => this.child.once('close', () => resolve()));
    // Preserve multi-byte characters split across pipe chunks (Chinese Skill names/replies).
    this.child.stdout.setEncoding('utf8');
    // stderr may contain private account diagnostics; it never crosses the bridge.
    this.child.stderr.on('data', () => undefined);
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => this.fail(error));
    this.child.on('close', () => { if (!this.closed) this.fail(new Error('原生进程提前退出，请检查登录或更新 Codex。')); });
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let end: number;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        let frame: CodexRpcFrame;
        try { frame = JSON.parse(line) as CodexRpcFrame; } catch { continue; }
        if (!frame || typeof frame !== 'object' || this.closed) continue;
        const waiting = typeof frame.id === 'number' && !frame.method ? this.pending.get(frame.id) : undefined;
        if (waiting) {
          this.pending.delete(frame.id as number);
          if (frame.error) waiting.reject(safeCodexError(frame.error.message));
          else waiting.resolve(frame.result || {});
        } else this.onFrame?.(frame);
      }
      if (this.buffer.length > 8 * 1024 * 1024) this.fail(new Error('原生协议输出过大，无法解析。'));
    });
  }
  private fail(value: unknown) {
    if (this.closed) return;
    const error = safeCodexError(value);
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
    this.onError?.(error);
    this.close();
  }
  request(method: string, params: unknown, options?: { timeoutMs: number; signal: AbortSignal }): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('Codex 连接已经关闭。'));
    const id = ++this.sequence;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      if (options) {
        const stop = () => {
          this.pending.delete(id);
          cleanup();
          reject(new Error('Codex 未及时返回接收确认，请核对聊天记录后再重试。'));
        };
        const timer = setTimeout(stop, options.timeoutMs);
        const cleanup = () => { clearTimeout(timer); options.signal.removeEventListener('abort', stop); };
        if (options.signal.aborted) return stop();
        options.signal.addEventListener('abort', stop, { once: true });
        this.pending.set(id, {
          resolve: value => { cleanup(); resolve(value); },
          reject: error => { cleanup(); reject(error); },
        });
      } else this.pending.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  notify(method: string, params: unknown = {}) { this.child.stdin.write(JSON.stringify({ method, params }) + '\n'); }
  respond(id: number | string, result: unknown) {
    if (this.closed) return;
    this.child.stdin.write(JSON.stringify({ id, result }) + '\n');
  }
  respondError(id: number | string, message: string) {
    if (this.closed) return;
    this.child.stdin.write(JSON.stringify({ id, error: { code: -32601, message } }) + '\n');
  }
  async initialize() {
    await this.request('initialize', { clientInfo: { name: this.options.clientName ?? 'oxlyc_text', version: '1.0.0' }, capabilities: { experimentalApi: true } });
    this.notify('initialized');
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const waiting of this.pending.values()) waiting.reject(new Error('Codex 请求已结束。'));
    this.pending.clear();
    if (this.options.stopProcess) {
      // Keep the root alive until its owned tree has been collected and stopped.
      this.stopped = this.options.stopProcess(this.child);
      void this.stopped.catch(() => undefined);
      return;
    }
    this.child.stdin.end();
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
  }
}
