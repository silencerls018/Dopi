import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import type { NativeCanvasResult } from '../../shared/nativeCanvas';
import { AcpRpc, acpAbortable, isAcpObject, type AcpJson, type AcpFrame } from './acpRpc';
import type { NativeCanvasTurnInput } from './runtime';
import type { ZCodeModelSelection as Model } from './zcodeModelInventory';
import { assertNativeReasoning, reasoningLevels } from './reasoning';

type ZCodeLaunch = {
  command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; workspaceKey: string;
  signal?: AbortSignal; launch?: RpcLaunch; setupTimeoutMs?: number;
};
type ZCodeServer = {
  type: 'http'; name: string; url: string; headers: Array<{ name: string; value: string }>;
  alwaysLoad?: boolean; timeoutMs?: number;
};
export type ZCodeProtocolInput = ZCodeLaunch & {
  sessionId?: string; model?: Model; thoughtLevel?: string; message: string;
  mcpServers: ZCodeServer[]; toolNames: string[]; signal: AbortSignal;
  /** Only a live, turn-owned relay may acknowledge a call from its own scoped catalog. */
  allowsRelayOperation?: (qualifiedName: string, args: unknown) => boolean;
  beforeSend?: () => Promise<void>; onSession: (sessionId: string) => void; onSubmitted: () => void;
  onEvent: NativeCanvasTurnInput['onEvent']; onApproval: NativeCanvasTurnInput['onApproval'];
};
type Host = {
  rpc: AcpRpc; signal: AbortSignal; ready: () => void;
  event?: (event: AcpJson) => void;
  permission?: (params: AcpJson) => Promise<boolean>;
};

function zcodeError(value: unknown): Error {
  const message = String(value instanceof Error ? value.message : value || '原生请求失败')
    .replace(/^(?:ZCode[：:]\s*)+/i, '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(["']?(?:access_token|refresh_token|accessToken|refreshToken|token|apiKey|api_key|authorization)["']?\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[redacted]')
    .replace(/\bsk-[a-z0-9_-]{8,}/gi, '[redacted]');
  return new Error('ZCode：' + message.slice(0, 1000));
}

function object(value: unknown): AcpJson {
  return isAcpObject(value) ? value : {};
}

// ZCode uses strict NDJSON, including reverse requests to the desktop host.
// Do not impersonate the ZCode client for its official plugins or account tokens.
async function receive(host: Host, frame: AcpFrame) {
  const { id, method, params } = frame;
  const { rpc, signal } = host;
  if (!method || signal.aborted) return;
  if (id === undefined) {
    if ((method === 'session/event' || method === 'state.updated') && params) host.event?.(params);
    return;
  }
  switch (method) {
    case 'session/requestRuntimePreferences':
      rpc.respond(id, { nativeSearchEnhancementsEnabled: false, toolSearchMode: 'off',
        agentAlwaysBackgroundEnabled: false, memoryEnabled: false, askUserQuestionAutoResolutionEnabled: false });
      break;
    case 'session/readReplyLanguage':
      rpc.respond(id, { language: null });
      break;
    case 'interaction/requestOfficialMcpAuthHeaders':
      rpc.respond(id, { ok: false, reason: 'official_auth_unavailable' });
      break;
    case 'interaction/requestProviderRuntimeHeaders':
      rpc.respond(id, { headersApplied: false, errorMessage: '此模型需要 ZCode 官方客户端授权，请选择已配置的可用模型' });
      break;
    case 'interaction/requestPermission': {
      const allowed = params && await host.permission?.(params);
      rpc.respond(id, { decision: allowed && !signal.aborted ? 'allow' : 'deny' });
      break;
    }
    case 'interaction/requestUserInput':
      rpc.respond(id, { action: 'cancel', reason: '请通过画布工具提问' });
      break;
    default:
      rpc.respondError(id, '此画布会话未提供该能力');
  }
}

// EOF lets ZCode flush session state and shut down any child processes. A hung
// server still goes through DOPI's per-process-tree cleanup on every exit path.
async function shutdown(rpc: AcpRpc) {
  const { child } = rpc;
  if (child.pid && child.exitCode === null && child.signalCode === null && child.stdin.writable) {
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 1500);
      child.once('close', () => { clearTimeout(timer); resolve(); });
      child.stdin.end();
    });
  }
  rpc.close();
  await rpc.stopped;
}

async function withServer<T>(input: ZCodeLaunch, run: (host: Host) => Promise<T>): Promise<T> {
  if (input.signal?.aborted) throw new Error('已停止');
  const rpc = new AcpRpc(input.command, input.cwd, input.args, input.env, 'ZCode', zcodeError, input.launch, 'zcode');
  const controller = new AbortController();
  const abort = () => controller.abort(new Error('已停止'));
  input.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('连接 ZCode 超时，请检查本机客户端和模型设置')),
    input.setupTimeoutMs ?? 60_000);
  const host: Host = { rpc, signal: controller.signal, ready: () => clearTimeout(timer) };
  rpc.onError = error => controller.abort(error);
  rpc.onFrame = frame => { void receive(host, frame).catch(error => controller.abort(error)); };
  try {
    await acpAbortable(rpc.request('runtime/capabilities', {}), controller.signal);
    return await run(host);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', abort);
    controller.abort();
    await shutdown(rpc);
  }
}

const workspace = (input: ZCodeLaunch) => ({ workspacePath: input.cwd, workspaceKey: input.workspaceKey });

/** A deferred empty session does not add an entry to ZCode history or submit a model request. */
export function probeZCodeSession(input: ZCodeLaunch): Promise<AcpJson> {
  return withServer(input, host => acpAbortable(host.rpc.request('session/create', {
    workspace: workspace(input), mode: 'plan', persistence: 'deferred', titleGenerationEnabled: false,
    mcpServers: [], toolAllowlist: [],
  }), host.signal));
}

function sameModel(actual: AcpJson, expected: Model) {
  return actual.providerId === expected.providerId && actual.modelId === expected.modelId;
}

export function zcodeReasoningLevels(reasoning: unknown) {
  const levels = object(reasoning).levels;
  return Array.isArray(levels) ? reasoningLevels(levels.map(item => object(item).value)) : undefined;
}

function requestedModel(snapshot: AcpJson, selection: Model, level?: string): Model {
  const available = object(object(snapshot.settings).model).available;
  const option = Array.isArray(available) ? available.find(item => sameModel(object(item?.ref), selection)) : undefined;
  if (!option || option.disabledReason) throw new Error('所选 ZCode 模型不可用，请刷新模型列表');
  const explicit = level ?? selection.options?.reasoningLevel;
  const reasoningEfforts = zcodeReasoningLevels(option.reasoning);
  if (explicit !== undefined) assertNativeReasoning({ name: '当前 ZCode 模型', reasoningEfforts }, explicit);
  const reasoningLevel = explicit ?? [option.reasoning?.defaultLevel, option.ref?.options?.reasoningLevel]
    .find(value => typeof value === 'string' && reasoningEfforts?.includes(value));
  return reasoningLevel ? { ...selection, options: { reasoningLevel } } : selection;
}

async function prepareSession(host: Host, input: ZCodeProtocolInput, selection: Model, tools: string[]) {
  const { rpc, signal } = host;
  const request = (method: string, params: AcpJson) => acpAbortable(rpc.request(method, params), signal);
  const scope = {
    workspace: workspace(input), toolAllowlist: tools,
    mcpServers: input.mcpServers.map(server => ({ ...server, protocolVersion: 'legacy', alwaysLoad: true })),
  };
  let snapshot = input.sessionId
    ? await request('session/resume', { ...scope, sessionId: input.sessionId }).catch(error => {
      if (error instanceof Error && /Session not found|project\.session-lineage-invalid/i.test(error.message)) {
        throw new Error('本机 ZCode 无法恢复该对话，画布聊天记录已保留，请新建对话。', { cause: error });
      }
      throw error;
    })
    : await request('session/create', { ...scope, mode: 'build',
      persistence: 'deferred', titleGenerationEnabled: false });
  const session = object(snapshot.session);
  const sessionId = session.sessionId;
  const location = object(session.workspace);
  if (typeof sessionId !== 'string' || !sessionId || (input.sessionId && sessionId !== input.sessionId)
    || location.workspaceKey !== input.workspaceKey || typeof location.workspacePath !== 'string'
    || path.relative(input.cwd, location.workspacePath) !== '') {
    throw new Error('ZCode 会话与当前画布不匹配，原记录已保留，请新建对话');
  }
  if (session.mode !== 'build') throw new Error('ZCode 未确认本次画布会话的权限模式，请新建对话');
  const model = requestedModel(snapshot, selection, input.thoughtLevel);
  const thoughtLevel = model.options?.reasoningLevel;
  const current = () => object(object(object(snapshot.settings).model).current);
  const reasoning = () => object(current().options).reasoningLevel ?? object(object(snapshot.settings).thoughtLevel).current;
  if (!sameModel(current(), model) || (thoughtLevel && reasoning() !== thoughtLevel)) {
    snapshot = await request('session/setModel', { sessionId, model, persistAsWorkspaceLastUsed: false });
  }
  if (thoughtLevel && reasoning() !== thoughtLevel) {
    snapshot = await request('session/setThoughtLevel', { sessionId, thoughtLevel, persistAsWorkspaceLastUsed: false });
  }
  if (!sameModel(current(), model) || (thoughtLevel && reasoning() !== thoughtLevel)) {
    throw new Error('ZCode 未确认所选模型或推理强度，请刷新模型列表');
  }
  const subscription = await request('session/subscribe', { sessionId, deliveryKind: 'desktop-continuous' });
  if (subscription.sessionId !== sessionId) throw new Error('ZCode 未能订阅当前会话');
  if (input.beforeSend) await acpAbortable(input.beforeSend(), signal);
  signal.throwIfAborted();
  return { sessionId, model };
}

function readUsage(payload: AcpJson): NativeCanvasResult['usage'] {
  const usage = object(payload.usage);
  const promptTokens = usage.inputTokens ?? usage.promptTokens;
  const completionTokens = usage.outputTokens ?? usage.completionTokens;
  if (typeof promptTokens !== 'number' || typeof completionTokens !== 'number') return;
  const totalTokens = typeof usage.totalTokens === 'number' ? usage.totalTokens : promptTokens + completionTokens;
  const cached = usage.cacheReadTokens ?? object(payload.cacheStats).cacheReadTokens;
  return { promptTokens, completionTokens, totalTokens, ...(typeof cached === 'number' && { cachedPromptTokens: cached }) };
}

async function sendTurn(host: Host, input: ZCodeProtocolInput, model: Model, sessionId: string, tools: string[]) {
  const { rpc, signal } = host;
  const inputId = randomUUID();
  let turnId: unknown, size = 0, lastStatus = '', ended = false;
  const status = (label: string) => {
    if (label === lastStatus || signal.aborted) return;
    lastStatus = label;
    input.onEvent({ type: 'runtime-status', label });
  };
  const approvals = new Set<string>();
  host.permission = async params => {
    const id = params.requestId, name = params.toolName;
    if (ended || params.sessionId !== sessionId || typeof name !== 'string' || !tools.includes(name)
      || typeof id !== 'string' || !id || approvals.has(id) || (params.turnId && params.turnId !== turnId)) return false;
    approvals.add(id);
    if (input.allowsRelayOperation) return typeof turnId === 'string' && !!turnId && params.turnId === turnId
      && !signal.aborted && input.allowsRelayOperation(name, params.input);
    const approved = await input.onApproval({ id, kind: 'command',
      description: 'ZCode 请求使用画布工具 ' + name + '\n' + JSON.stringify(params.input ?? {}).slice(0, 12000) });
    return approved && !ended;
  };
  // session/send acknowledges acceptance only. Completion arrives on the subscribed
  // event stream, and may be delivered in the same pipe chunk as the acknowledgement.
  const finished = new Promise<AcpJson>(resolve => {
    host.event = event => {
      if (ended || event.sessionId !== sessionId) return;
      // A rejection during background admission can follow an accepted send
      // without ever creating a turn. ZCode still publishes this terminal state.
      if (event.type === 'state.updated' && (event.reason === 'prompt_failed' || event.reason === 'prompt_completed')) {
        ended = true;
        resolve({ error: { message: event.reason === 'prompt_failed'
          ? '本轮请求未能执行，请检查模型和连接设置' : '本轮已结束，但未收到回复正文' } });
        return;
      }
      const payload = object(event.payload);
      if (payload.inputId && payload.inputId !== inputId) return;
      if (event.type === 'turn.started' && payload.inputId === inputId) turnId = event.turnId;
      if (turnId && event.turnId ? event.turnId !== turnId : payload.inputId !== inputId) return;
      if (event.type === 'turn.completed' || event.type === 'turn.failed') {
        ended = true;
        resolve(payload);
      } else if (event.type === 'tool.updated') {
        if (payload.kind === 'started') status('ZCode 正在调用画布工具');
        if (payload.kind === 'result') status('ZCode 正在整理结果');
      } else if (event.type === 'model.streaming') {
        if (payload.kind === 'reasoning_delta') status('ZCode 正在思考');
        if (payload.kind !== 'text_delta' || typeof payload.delta !== 'string' || !payload.delta) return;
        size += payload.delta.length;
        if (size > 8 * 1024 * 1024) throw new Error('ZCode 回复过大');
        input.onEvent({ type: 'content-delta', delta: payload.delta });
      }
    };
  });
  try {
    const ack = await acpAbortable(rpc.request('session/send', { sessionId, inputId,
      content: input.message, modelSelection: model }), signal);
    if (ack.accepted !== true || ack.sessionId !== sessionId) throw new Error('ZCode 未确认接收本条消息');
    host.ready();
    input.onSession(sessionId);
    input.onSubmitted();
    const result = await acpAbortable(finished, signal);
    if (result.error) throw zcodeError(object(result.error).message || '本轮执行失败');
    if (result.resultType === 'cancelled') throw new Error('已停止');
    if (result.resultType !== 'success') throw new Error('ZCode 本轮未完成，请检查模型额度和调用次数限制');
    if (typeof result.response !== 'string' || !result.response.trim()) throw new Error('ZCode 未返回回复正文');
    return { text: result.response, usage: readUsage(result) };
  } catch (error) {
    if (!ended) {
      ended = true;
      // ZCode app-server rejects concurrent session/send. Never authorize a
      // stop-and-send follow-up if the previous stop may not have reached it.
      const stop = rpc.request('session/stop', { sessionId }).then(() => true, () => false);
      let timer: NodeJS.Timeout | undefined;
      const stopped = await Promise.race([stop, new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(false), 2000);
      })]);
      clearTimeout(timer);
      if (input.signal.aborted && !stopped) throw new Error('ZCode 未确认停止本轮，请核对会话，未发送补充消息', { cause: error });
    }
    throw error;
  }
}

export async function runZCodeProtocol(input: ZCodeProtocolInput): Promise<NativeCanvasResult> {
  const selection = input.model;
  if (!selection || /^account:.*-start-plan$/i.test(selection.providerId)) {
    throw new Error('请在 ZCode 中选择可用的 API 模型或 Coding Plan，体验套餐仅支持官方客户端');
  }
  const tools = input.mcpServers.flatMap(server => input.toolNames.map(name => 'mcp__' + server.name + '__' + name));
  return withServer(input, async host => {
    const { sessionId, model } = await prepareSession(host, input, selection, tools);
    return sendTurn(host, input, model, sessionId, tools);
  });
}
