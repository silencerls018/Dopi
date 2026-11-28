import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import type { NativeDecision, NativeDecisionWorker } from '../nativeDecisionSessions';
import type { ToolSelection } from '../qoderAgent/toolBridge';
import { parseModelToolOutput } from '../qoderAgent/modelToolProtocol';
import { inactivityTimer } from '../inactivityTimer';

type Child = ChildProcessByStdio<Writable, Readable, Readable>;
type Json = Record<string, unknown>;
type Rpc = { resolve: (value: Json) => void; reject: (error: Error) => void };
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const MAX_FRAME = 8 * 1024 * 1024;

/** One isolated ACP process and one native session. Native tools stay disabled;
 * JSON decisions describe proposals that only Hermes may execute. */
export class WorkBuddyAcpWorker implements NativeDecisionWorker {
  private ended = false;
  private active = false;
  private sequence = 0;
  private buffer = '';
  private stderr = '';
  private sessionId?: string;
  private requests = new Map<number, Rpc>();
  private output = '';
  private proxyCalls = new Set<string>();
  private onText?: (text: string) => void;
  private progress?: () => void;
  private termination: Promise<void>;
  get alive() { return !this.ended && this.options.child.exitCode === null && this.options.child.signalCode === null; }

  constructor(private options: { child: Child; cwd: string; model?: string; proposalTools?: string[];
    onProgress?: (activity: 'reasoning' | 'tool') => void;
    failure: (value: unknown) => Error }) {
    const child = options.child;
    this.termination = new Promise(resolve => child.once('close', () => resolve()));
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
        this.consume(line);
      }
      if (this.buffer.length > MAX_FRAME) this.fail(new Error('WorkBuddy ACP 数据帧过大'));
    });
    child.stderr.on('data', (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-4000); });
    child.stdin.on('error', error => this.fail(options.failure(error)));
    child.on('error', error => this.fail(options.failure(error)));
    child.on('close', code => {
      this.ended = true;
      this.rejectAll(options.failure(this.stderr || `ACP 会话提前退出（${String(code)}）`));
    });
  }

  private send(value: unknown) { this.options.child.stdin.write(JSON.stringify(value) + '\n'); }
  private request(method: string, params: unknown): Promise<Json> {
    if (!this.alive) return Promise.reject(new Error('WorkBuddy 会话已关闭'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      try { this.send({ jsonrpc: '2.0', id, method, params }); }
      catch (error) { this.fail(this.options.failure(error)); }
    });
  }
  private rejectAll(error: Error) {
    for (const request of this.requests.values()) request.reject(error);
    this.requests.clear();
  }
  private fail(error: Error) {
    this.rejectAll(error);
    void this.close();
  }
  private consume(line: string) {
    if (this.ended || !line.trim()) return;
    if (line.length > MAX_FRAME) { this.fail(new Error('WorkBuddy ACP 数据帧过大')); return; }
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { return; } // Native startup may print diagnostics.
    if (!object(frame) || frame.jsonrpc !== '2.0') { this.fail(new Error('WorkBuddy 返回了无效 ACP 数据帧')); return; }
    // Server requests have their own ID namespace. Never resolve our request
    // with a peer request that happens to carry the same numeric ID.
    if (typeof frame.method === 'string' && frame.id !== undefined) {
      try { this.send({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: 'Hermes decision endpoint exposes no native client tools' } }); }
      catch { /* close below rejects every pending request */ }
      this.fail(new Error('WorkBuddy 请求了原生客户端操作；工具只能由 Hermes 执行'));
      return;
    }
    if (frame.method === 'session/update') {
      const params = frame.params;
      if (!this.active || !object(params) || params.sessionId !== this.sessionId || !object(params.update)) return;
      const update = params.update;
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const name = object(update._meta) ? update._meta['codebuddy.ai/toolName'] : undefined;
        const callId = update.toolCallId;
        const allowed = typeof name === 'string' && this.options.proposalTools?.includes(name);
        if (typeof callId === 'string' && (allowed || this.proxyCalls.has(callId) && name === undefined)) {
          this.progress?.();
          this.options.onProgress?.('tool');
          this.proxyCalls.add(callId); return;
        }
        this.fail(new Error('WorkBuddy 尝试了原生工具调用；没有交给 BOT 执行'));
        return;
      }
      if (update.sessionUpdate === 'interruption_request') {
        this.fail(new Error('WorkBuddy 请求了原生审批；审批只能由 Hermes 执行')); return;
      }
      if (update.sessionUpdate === 'agent_thought_chunk' && object(update.content)
        && update.content.type === 'text' && typeof update.content.text === 'string' && update.content.text.length) {
        this.progress?.(); this.options.onProgress?.('reasoning'); return;
      }
      if (update.sessionUpdate === 'agent_message_chunk' && object(update.content) && update.content.type === 'text') {
        if (typeof update.content.text !== 'string') { this.fail(new Error('WorkBuddy ACP 文本片段无效')); return; }
        if (update.content.text.length) this.progress?.();
        this.output += update.content.text;
        if (this.output.length > MAX_FRAME) { this.fail(new Error('WorkBuddy ACP 响应过大')); return; }
        this.onText?.(update.content.text);
      }
      return;
    }
    if (frame.method !== undefined || typeof frame.id !== 'number') return;
    const pending = this.requests.get(frame.id);
    if (!pending) return;
    this.requests.delete(frame.id);
    if (object(frame.error)) pending.reject(this.options.failure(frame.error.message || 'ACP 请求失败'));
    else if (object(frame.result)) pending.resolve(frame.result);
    else pending.reject(new Error('WorkBuddy ACP 请求没有有效结果'));
  }

  private async initialize() {
    if (this.sessionId) return;
    const initialized = await this.request('initialize', { protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: 'oxlyc-hermes-decision', version: '1.0.0' } });
    if (initialized.protocolVersion !== 1) throw new Error('WorkBuddy ACP 协议版本不兼容');
    const created = await this.request('session/new', { cwd: this.options.cwd, mcpServers: [] });
    if (typeof created.sessionId !== 'string' || !created.sessionId) throw new Error('WorkBuddy 未创建 ACP 会话');
    this.sessionId = created.sessionId;
    if (this.options.model && this.options.model !== 'auto'
      && (!object(created.models) || created.models.currentModelId !== this.options.model))
      throw new Error('WorkBuddy 未应用选定模型');
    // --effort already populates the isolated CLI's reasoningEffort setting.
    // ACP thought_level is a different operation: it also forces thinkingEnabled
    // and high response verbosity. Do not change those flags during transport
    // optimization. Native thought_level metadata shows session overrides only,
    // so "enabled" does not mean the launch-time effort was ignored.
  }

  async close() {
    if (!this.ended) {
      this.ended = true;
      // Tell ACP to stop first, then terminate. Cancelled/errored native state
      // never returns to the pool and cannot consume a later task's receipt.
      try {
        if (this.active && this.sessionId) this.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.sessionId } });
      } catch { /* a broken pipe is already being reclaimed */ }
      this.rejectAll(new Error('WorkBuddy 会话已关闭'));
      this.options.child.stdin.end();
      if (this.options.child.exitCode === null && this.options.child.signalCode === null) this.options.child.kill();
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.termination, new Promise<void>(resolve => { timer = setTimeout(resolve, 1000); })]);
    clearTimeout(timer);
  }

  async run(prompt: string, selection: ToolSelection, onText: (text: string) => void,
    signal: AbortSignal, timeoutMs: number): Promise<NativeDecision> {
    if (!this.alive || signal.aborted) throw new Error(signal.aborted ? '已取消' : 'WorkBuddy 会话已关闭');
    if (this.active) throw new Error('WorkBuddy 会话已有请求正在执行');
    this.active = true; this.output = '';
    // Tool decisions become visible only after a successful native end_turn
    // and host validation. JSON fragments are never exposed as user replies.
    this.onText = selection.tools.length ? undefined : onText;
    const abort = () => this.fail(new Error('已取消'));
    const timer = inactivityTimer(timeoutMs, () => this.fail(new Error('WorkBuddy 本轮响应超时：连续没有有效进展')));
    this.progress = timer.progress;
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted) { abort(); throw new Error('已取消'); }
      await this.initialize();
      const instruction = selection.tools.length
        ? (selection.required ? '本轮必须提出至少一个所提供的 BOT 工具调用。' : '任务完成时返回回答及空 tool_calls。')
          + '只输出完整 JSON 对象，不使用代码块，不调用任何原生工具。\n\n'
        : '';
      const result = await this.request('session/prompt', { sessionId: this.sessionId,
        prompt: [{ type: 'text', text: instruction + prompt }] });
      const error = result.errorMessage || (object(result._meta) ? result._meta['codebuddy.ai/errorMessage'] : undefined);
      if (error || result.stopReason !== 'end_turn') throw this.options.failure(error || `ACP 结束状态 ${String(result.stopReason)}`);
      if (!this.alive || signal.aborted) throw new Error('已取消');
      if (!this.output.trim()) throw new Error('WorkBuddy 没有返回有效回答');
      if (!selection.tools.length) return { content: this.output, calls: [], reusable: true };
      const text = this.output.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1');
      const decision = parseModelToolOutput(text, selection, 'WorkBuddy');
      if (decision.content) onText(decision.content);
      return { ...decision, reusable: true };
    } catch (error) {
      await this.close();
      throw error;
    } finally {
      timer.clear(); signal.removeEventListener('abort', abort);
      this.onText = undefined; this.progress = undefined; this.active = false;
    }
  }
}
