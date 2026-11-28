import { argumentIdentity, digest } from './conversationIdentity';
import { runQoderAgentText, type QoderAgentEntry, type QoderAgentLaunchInput } from './workerLaunch';
import { nativeToolInstructions, startToolBridge, type ChatToolCall, type ToolSelection } from './toolBridge';
import { inactivityTimer } from '../inactivityTimer';
import type { ProviderObserver } from '../../../hermes-embed/embed/provider-activity-types';

export type ChatMessage = { role: string; content: unknown; tool_calls?: unknown; tool_call_id?: unknown; name?: unknown };
type Bridge = Awaited<ReturnType<typeof startToolBridge>> & {
  prepareInput?: (input: QoderAgentLaunchInput) => QoderAgentLaunchInput;
};
type Turn = {
  messages: ChatMessage[]; text: string; required: boolean; onText: (text: string) => void;
  progress: (kind: string) => void;
  observer?: ProviderObserver;
  finish: (calls?: ChatToolCall[], error?: Error) => void;
};
type Session = {
  key: string; abort: AbortController; bridge?: Bridge; worker?: Promise<void>;
  turn?: Turn; queue: ChatToolCall[]; returned: ChatToolCall[]; expected: string[];
  text: string; done: boolean; error?: Error; closed: boolean;
  originalProposal?: boolean;
  idle?: NodeJS.Timeout; flush?: NodeJS.Timeout;
  disposal?: Promise<void>;
};

// Mirror Hermes' API-copy normalization only. Identity, roles, tool names,
// argument values and every earlier result still participate in the match.
const messageHash = (m: ChatMessage) => digest({ role: m.role,
  content: typeof m.content === 'string' ? m.content.trim() : m.content ?? '', name: m.name,
  ...(m.tool_calls ? { tool_calls: Array.isArray(m.tool_calls) ? m.tool_calls.map(call =>
    call?.function ? { ...call, function: { ...call.function, arguments: argumentIdentity(call.function.arguments) } } : call) : m.tool_calls } : {}),
  ...(m.role === 'tool' ? { tool_call_id: m.tool_call_id } : {}) });

/** Owns live workers only while Hermes is in one tool loop. Every proposal still
 * crosses the normal Hermes executor; no production tool runs inside Qoder. */
export class QoderContinuousSessions {
  private sessions = new Set<Session>();
  private byCall = new Map<string, Session>();
  private closing = false;
  constructor(private options: { idleMs?: number; maxSessions?: number;
    runWorker?: typeof runQoderAgentText; streamToolBatches?: boolean;
    startBridge?: (...args: Parameters<typeof startToolBridge>) => Promise<Bridge>;
    toolInstructions?: typeof nativeToolInstructions;
    label?: string; runtimeKey?: () => string; log?: (event: Record<string, unknown>) => void } = {}) {}

  private get streamToolBatches() { return this.options.streamToolBatches ?? !this.options.runWorker; }

  private get label() { return this.options.label || 'Qoder'; }

  private log(event: Record<string, unknown>) {
    (this.options.log || (event => console.info('[qoder-session]', JSON.stringify(event))))(event);
  }
  private forgetCalls(session: Session) {
    for (const call of session.returned) this.byCall.delete(call.id);
    session.returned = [];
  }
  private dispose(session: Session, error?: Error): Promise<void> {
    if (session.disposal) return session.disposal;
    session.closed = true;
    clearTimeout(session.idle); clearTimeout(session.flush);
    this.forgetCalls(session);
    session.turn?.finish(undefined, error || new Error(`${this.label} 会话已关闭`));
    session.abort.abort();
    // Cancel and backend shutdown can overlap. Keep this worker tracked until
    // both its MCP socket and child process have actually finished closing.
    session.disposal = (async () => {
      await session.bridge?.close();
      await session.worker;
    })().finally(() => this.sessions.delete(session));
    return session.disposal;
  }
  async close() {
    this.closing = true;
    await Promise.all([...this.sessions].map(s => this.dispose(s)));
  }
  private pump(session: Session) {
    if (session.closed || !session.turn) return;
    if (session.text) {
      const text = session.text; session.text = '';
      session.turn.text += text; session.turn.onText(text);
    }
    if (session.error) { void this.dispose(session, session.error); return; }
    if (session.queue.length) {
      // Qoder supplies a complete model-message batch. Other workers without a
      // proposal stream retain their existing MCP arrival batching behavior.
      if (!session.flush) session.flush = setTimeout(() => {
        session.flush = undefined;
        if (!session.turn || session.closed) return;
        const calls = session.queue.splice(0);
        session.returned = calls;
        for (const call of calls) this.byCall.set(call.id, session);
        session.expected = [...session.turn.messages.map(messageHash), messageHash({ role: 'assistant',
          content: session.turn.text || null, tool_calls: calls })];
        session.idle = setTimeout(() => {
          this.log({ event: 'expired', waiting: 'Hermes tool result' });
          void this.dispose(session);
        }, this.options.idleMs ?? 120_000);
        session.idle.unref();
        session.turn.finish(calls);
        // Original-name proposals have no pending native MCP response to resume.
        // Preserve their real Hermes result in the next request's full history.
        if (session.originalProposal) void this.dispose(session);
      }, this.streamToolBatches || session.originalProposal ? 0 : 20);
      return;
    }
    if (session.done) {
      session.turn.finish(undefined, session.turn.required ? new Error(`${this.label} 未返回要求的工具调用；没有执行任何工具`) : undefined);
      void this.dispose(session);
    }
  }
  private canResume(session: Session, key: string, messages: ChatMessage[]) {
    if (session.closed || session.turn || session.key !== key || !session.returned.length) return false;
    if (messages.length !== session.expected.length + session.returned.length) return false;
    if (!session.expected.every((hash, i) => messageHash(messages[i]) === hash)) return false;
    const results = messages.slice(session.expected.length);
    return results.every(m => m.role === 'tool') && new Set(results.map(m => m.tool_call_id)).size === results.length
      && session.returned.every(call => results.some(m => m.tool_call_id === call.id));
  }

  async run(entry: QoderAgentEntry, prompt: string, system: string, onText: (text: string) => void,
    signal: AbortSignal, timeoutMs: number, selection: ToolSelection, model: string | undefined,
    messages: ChatMessage[], reasoningEffort?: string, observer?: ProviderObserver): Promise<ChatToolCall[] | undefined> {
    if (this.closing || signal.aborted) throw new Error('已取消');
    const key = digest({ entry, system, model, reasoningEffort, runtime: this.options.runtimeKey?.(), tools: [...selection.tools].sort((a, b) => a.function.name.localeCompare(b.function.name)) });
    const candidates = new Set(messages.filter(m => m.role === 'tool').map(m => this.byCall.get(String(m.tool_call_id))).filter(Boolean) as Session[]);
    let session = [...candidates].find(s => this.canResume(s, key, messages));
    const resumed = !!session;
    // Never silently run two workers from a replayed/concurrent continuation.
    if ([...candidates].some(s => s.turn)) throw new Error(`此 ${this.label} 会话已有请求正在执行，请等待本轮结束`);
    for (const old of candidates) if (old !== session) {
      this.log({ event: 'restart', reason: 'conversation, model or tool definitions changed' });
      await this.dispose(old);
    }
    if (!session) {
      if (this.sessions.size >= (this.options.maxSessions ?? 12)) throw new Error(`${this.label} 并发会话已满，请等待当前任务完成`);
      session = { key, abort: new AbortController(), queue: [], returned: [], expected: [], text: '', done: false, closed: false };
      this.sessions.add(session);
    }
    const current = session;
    clearTimeout(current.idle);
    const results = resumed ? messages.slice(current.expected.length) : [];
    // Retain byCall until this turn finishes so concurrent retries are rejected.
    const startedAt = Date.now();
    let firstTextMs: number | undefined;
    let firstProgressMs: number | undefined;
    let lastProgressMs: number | undefined;
    const progressKinds = new Set<string>();
    const pending = new Promise<ChatToolCall[] | undefined>((resolve, reject) => {
      const abort = () => { void this.dispose(current, new Error('已取消')); };
      const timer = inactivityTimer(timeoutMs, () => {
        void this.dispose(current, new Error(`${this.label} 本轮响应超时：连续 ${Math.ceil(timeoutMs / 1000)} 秒没有有效进展，已停止本轮会话`));
      });
      const progress = (kind: string) => {
        timer.progress(); firstProgressMs ??= Date.now() - startedAt;
        lastProgressMs = Date.now() - startedAt; progressKinds.add(kind);
      };
      signal.addEventListener('abort', abort, { once: true });
      current.turn = { messages, text: '', required: selection.required,
        progress, observer,
        onText: text => { if (text.length) progress('text'); firstTextMs ??= Date.now() - startedAt; onText(text); },
        finish: (calls, error) => {
          if (!current.turn) return;
          timer.clear(); signal.removeEventListener('abort', abort);
          current.turn = undefined;
          // Previous tool ids no longer address this session.
          for (const result of results) this.byCall.delete(String(result.tool_call_id));
          this.log({ event: 'turn', reused: resumed, elapsedMs: Date.now() - startedAt,
            firstTextMs, firstProgressMs, lastProgressMs, progressKinds: [...progressKinds],
            tools: calls?.map(c => c.function.name) ?? [], error: error?.message });
          if (error) reject(error); else resolve(calls);
        } };
    });
    // Install the consumer before delivering results: the same Qoder process can
    // immediately continue generating. Do not close its pending MCP response early.
    try {
      if (resumed) {
        for (const result of results) current.bridge!.deliver(String(result.tool_call_id), result.content);
        current.returned = [];
        this.pump(current);
      } else {
        if (selection.tools.length) current.bridge = await (this.options.startBridge || startToolBridge)(selection.tools, call => {
          if (current.closed) return;
          current.turn?.progress('tool-call');
          current.queue.push(call); this.pump(current);
        }, { continuous: true, streamProposals: this.streamToolBatches,
          onActivity: () => current.turn?.progress('context-read') });
        if (current.closed || signal.aborted) { await this.dispose(current, new Error('已取消')); await current.bridge?.close(); }
        else {
          const protocol = current.bridge ? '\n\nHermes 工具协议：使用 hermes MCP 中真实提供的工具。工具由 Hermes 执行，返回值是真实外部数据。'
            + '在同一会话中根据工具结果继续当前任务；已读资料无需重复读取。需要工具时实际调用，不能用正文模拟调用。'
            + (selection.required ? '首次响应必须调用提供的工具；收到结果后按任务完成情况继续。' : '')
            + (this.options.toolInstructions || nativeToolInstructions)(selection.tools) : '';
          const input: QoderAgentLaunchInput = {
            prompt, systemPromptAppend: system + protocol, model, reasoningEffort, mcpConfig: current.bridge?.config,
            proposalTools: selection.tools,
            signal: current.abort.signal, timeoutMs: 0,
          };
          current.worker = (this.options.runWorker || runQoderAgentText)(entry,
            current.bridge?.prepareInput?.(input) ?? input, frame => {
            if (frame.type === 'text') { current.text += frame.text; this.pump(current); }
            else if (frame.type === 'tool_proposal') {
              current.originalProposal = true;
              current.turn?.progress('tool-call');
              current.queue.push(...frame.calls); this.pump(current);
            }
            else if (frame.type === 'tool_batch') {
              current.turn?.progress('tool-call');
              current.queue.push(...current.bridge!.plan(frame.calls)); this.pump(current);
            }
            else if (frame.type === 'progress') {
              current.turn?.progress(frame.activity);
              current.turn?.observer?.onActivity?.({ phase: frame.activity === 'tool' ? 'preparing-tool' : 'reasoning' });
            }
            else if (frame.type === 'reasoning') {
              current.turn?.progress('reasoning');
              current.turn?.observer?.onReasoning?.(frame.text);
            }
            else if (frame.type === 'activity') {
              current.turn?.progress(frame.activity.phase);
              current.turn?.observer?.onActivity?.(frame.activity);
            }
            else if (frame.type === 'turn_start') current.turn?.progress('message-start');
          })
            .then(() => { current.done = true; this.pump(current); }, error => {
              current.error = error instanceof Error ? error : new Error(String(error));
              if (!current.closed) {
                if (current.turn) this.pump(current);
                else { this.log({ event: 'worker-error', error: current.error.message }); void this.dispose(current); }
              }
            });
        }
      }
    } catch (error) { await this.dispose(current, error instanceof Error ? error : new Error(String(error))); }
    return pending;
  }
}
