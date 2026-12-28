import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import { readProxyPrefs } from '../../proxySettings';
import type { NativeCanvasResult, NativeCanvasSteer } from '../../shared/nativeCanvas';
import { isDramaAssetWritingTurn, isDramaDraftThread, needsFinalDramaReply } from '../../shared/dramaSkill';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { acpAbortable as abortable } from './acpRpc';
import { replyWaitNotice } from './replyWaitNotice';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { discoverConfiguredWorkBuddyEntry, type resolveConfiguredWorkBuddyEntry } from '../workbuddyAgent/service';
import { buildWorkBuddyEnv } from '../workbuddyAgent/workerLaunch';
import type { WorkBuddyEntry } from '../workbuddyAgent/installationDiscovery';
import { createCanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore, resolveAcpSessionId } from './sessionStore';
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { WorkBuddyCanvasRpc, type WorkBuddyFrame } from './workbuddyRpc';
import { resolveWorkBuddyDefaultModel } from './workbuddyModel';
import { nativeCanvasTaskGuidance } from './taskGuidance';
import { restrictNativeTools } from './canvasToolPolicy';
import { acpPermission } from './acpPermission';
import { acpSkillAttachments, providerCanvasTools } from './providerCanvasTools';
import { applyWorkBuddyReasoning, assertWorkBuddyModel, assertWorkBuddyReasoning } from './workbuddyReasoning';
import { applyWorkBuddyContext } from './workbuddyContext';
import { AcpReplyText } from './acpReplyText';
import { countWritingCharacters, withWritingCharacterCount } from './workbuddyWritingTools';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';

type Json = Record<string, unknown>;
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
type Dependencies = { resolveEntry?: typeof resolveConfiguredWorkBuddyEntry; launch?: RpcLaunch;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number;
  resolveDefaultModel?: typeof resolveWorkBuddyDefaultModel; steerTimeoutMs?: number; steerProbeTimeoutMs?: number };

export function nativeCanvasWorkBuddyArgs(entry: WorkBuddyEntry, model?: string, mcpFile?: string, reasoningEffort?: string, instructions?: string, restricted = true): string[] {
  return [...(entry.runtimeScript ? [entry.runtimeScript] : []), '--acp',
    // The empty argv entry disables built-ins only. The per-turn MCP allowlist is independent.
    '--tools', restricted ? '' : 'Read,Write,Edit,Bash,Glob,Grep', '--permission-mode', 'default',
    '--strict-mcp-config', '--mcp-config', mcpFile || '{"mcpServers":{}}', '--allowedTools', 'mcp__oxlyc_canvas__*',
    '--setting-sources', 'none', '--settings', '{"disableAllHooks":true,"enabledPlugins":{}}',
    ...(reasoningEffort ? ['--effort', reasoningEffort] : []),
    ...(model && model !== 'auto' ? ['--model', model] : []), '--append-system-prompt', instructions ?? (restricted ? '只用本轮提供的应用工具。' : [
      'You are the native WorkBuddy agent in the Oxlyc canvas. The provided oxlyc_canvas MCP tools can read and edit the current canvas when the task requires it.',
      nativeCanvasTaskGuidance,
      'Canvas and media generation must use these tools. The canvas host applies the current task authorization and cost notices; never bypass its tools using shell or external services.',
      'Use only the isolated current working directory for scripts and deliverables. Never edit application storage, project files or chat mappings using shell.',
      'Only the current turn supplies selected nodes and manual Skills. If no selection is attached this turn, none is selected. Built-in creative Skills may separately be loaded when available and relevant under the discovery rules above.',
      'Native command permissions for required Skill scripts are handled by the host task policy. Keep file outputs in this workspace and report absolute paths.',
    ].join('\n'))];
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (object(value)) return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}

/** ACP may omit kind or report "other" for Bash. Never show raw arguments, user paths or tool titles. */
function requestedOperation(tool: Json): string {
  const raw = object(tool.rawInput) ? tool.rawInput : {};
  const command = typeof raw.command === 'string' ? raw.command : '';
  if (tool.kind === 'edit' || tool.kind === 'delete') return '修改文件';
  if (command || tool.kind === 'execute' || /^(?:Bash|PowerShell|Shell)\b/i.test(String(tool.title || ''))) {
    return /^\s*(?:find|ls|dir|Get-ChildItem)\b/i.test(command) ? '用本机命令列出文件' : '执行本机命令';
  }
  if (tool.kind === 'read' || tool.kind === 'search') return '直接查阅本机文件';
  return '使用本轮清单以外的工具';
}
function historyUpdate(params: Json, update: Json): boolean {
  // Older clients may supply replay metadata instead of a boolean. Explicit false is live.
  const replay = (value: unknown) => value !== undefined && value !== false;
  for (const meta of [params._meta, update._meta]) {
    if (!object(meta)) continue;
    if (replay(meta['codebuddy.ai/historyReplay'])) return true;
    const nested = meta['codebuddy.ai'];
    if (object(nested) && (nested.mode === 'history' || replay(nested.historyReplay))) return true;
  }
  return false;
}

/** One native ACP session, actual scoped MCP execution, no Hermes decision/provider layer. */
export async function runWorkBuddyCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<NativeCanvasResult> {
  if (input.signal.aborted) throw new Error('已停止');
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = dependencies.resolveEntry ? dependencies.resolveEntry() : await discoverConfiguredWorkBuddyEntry();
  input.signal.throwIfAborted();
  if (!entry) throw new Error('未找到本机 WorkBuddy 官方 CLI，请在模型连接中安装并登录');
  const identity = { ...input, agent: 'workbuddy' as const };
  // Script breakdowns have their own execution scope. Asset previews use a fresh
  // drama thread with inline rules or a bound writing Skill supplied as an ACP resource.
  const assetWriting = isDramaAssetWritingTurn(input);
  const ordinaryCanvas = !input.execution && !input.scope && !isDramaDraftThread(input.threadId);
  const restricted = restrictNativeTools(input);
  const reply = new AcpReplyText(needsFinalDramaReply(input));
  const releaseTurn = input.execution?.beginTurn() || (dependencies.beginTurn || beginCanvasAssistantTurn)(identity,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  let released = false;
  const release = () => { if (!released) { released = true; releaseTurn(); } };
  const controller = new AbortController();
  // Invalidate in-flight HTTP operations immediately. Process-tree shutdown can take several seconds.
  controller.signal.addEventListener('abort', release, { once: true });
  const abort = () => controller.abort(new Error('已停止'));
  input.signal.addEventListener('abort', abort, { once: true });
  let rpc: WorkBuddyCanvasRpc | undefined, relay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined;
  let mcpFile: string | undefined;
  let active = false, sessionId = '', waiting = 0;
  let promptAccepted = false;
  let steer: NativeCanvasSteer | undefined;
  let ownerRequestId: string | undefined;
  const steerReceipts = new Map<string, (receipt: { owner?: string } | null) => void>();
  let previewDeniedOperation = '';
  let usage: NativeCanvasResult['usage'];
  let deadline: ReturnType<typeof replyWaitNotice> | undefined;
  let lastStatus = '';
  const status = (label: string) => { if (label !== lastStatus && !controller.signal.aborted) { lastStatus = label; input.onEvent({ type: 'runtime-status', label }); } };
  const restartDeadline = () => {
    deadline?.clear();
    if (active && !waiting && !controller.signal.aborted) deadline = replyWaitNotice('WorkBuddy', status, dependencies.timeoutMs);
  };
  const wait = (started: boolean) => { waiting = Math.max(0, waiting + (started ? 1 : -1)); restartDeadline(); };
  const setupTimer = setTimeout(() => controller.abort(new Error('连接本机 WorkBuddy 超时，请检查 CLI 登录和网络')),
    Math.min(dependencies.timeoutMs ?? 60_000, 60_000));
  const stopConnection = () => {
    try { if (rpc && sessionId && active) rpc.notify('session/cancel', { sessionId }); } catch { /* A broken pipe is reclaimed below. */ }
    rpc?.close();
  };
  controller.signal.addEventListener('abort', stopConnection, { once: true });
  try {
    const store = nativeCanvasSessionStore(identity), saved = store.read();
    const skills = prepareNativeCanvasSkills(nativePromptSkills(input), store.workspace);
    let skillsProvided = false;
    const markSkillsProvided = () => {
      if (skillsProvided) return;
      skillsProvided = true;
      if (!pagedSkill) for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
    };
    status(saved ? '正在恢复 WorkBuddy 对话' : '正在连接本机 WorkBuddy');
    // ACP refreshes its catalog on load. Keep Codex's persisted dynamic-tool schema unchanged.
    const createClient = () => (dependencies.createMcpClient || createCanvasMcpClient)(identity, controller.signal);
    const host = providerCanvasTools(identity, () => ordinaryCanvas
      ? withWritingCharacterCount(createClient(), controller.signal) : createClient());
    const pagedSkill = await host.pagedSkillInstruction(skills);
    const mcp = host.client;
    const independent = input.assetFeedback === 'independent';
    const { plainChat } = host;
    const instructions = input.execution?.instructions ?? (ordinaryCanvas && !independent && input.assetFeedback !== 'history' ? [host.instructions,
      `任务有明确字符数要求时，用 oxlyc_canvas_run 调用 ${countWritingCharacters}，参数 texts 可一次核对多个候选稿，无需运行终端命令。`,
    ].join('\n') : host.instructions);
    const tools = plainChat ? [] : await abortable(mcp.listTools(), controller.signal);
    const toolsHash = createHash('sha256').update(canonical([...tools].sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
    // ACP load preserves the last session model. Resolve the CLI's public default metadata
    // explicitly when switching a resumed conversation back to the UI's "auto" choice.
    const requestedModel = saved && (!input.model || input.model === 'auto')
      ? await abortable((dependencies.resolveDefaultModel || resolveWorkBuddyDefaultModel)(entry, controller.signal), controller.signal) : input.model;
    // ACP reconnects the supplied MCP catalog on every load; unlike Codex dynamicTools it can refresh in place.
    if (!plainChat) relay = await abortable(createWorkBuddyMcpRelay(mcp, tools, controller.signal, (name, started) => {
      wait(started); if (started) {
        reply.startTool();
        status(name === countWritingCharacters ? 'WorkBuddy 正在核对提示词字符数' : `WorkBuddy 正在使用画布工具：${name}`);
      }
    }), controller.signal);
    controller.signal.throwIfAborted();
    mcpFile = path.join(path.dirname(store.workspace), `workbuddy-mcp-${randomUUID()}.json`);
    // CLI 2.182 advertises HTTP ACP MCP, but strict CLI config takes precedence over
    // session/new.mcpServers. Use its documented per-process config, as the official CLI expects.
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: relay ? { oxlyc_canvas: { type: 'http', url: relay.server.url,
      // The two ordinary entry points must be callable without CLI ToolSearch.
      defer_loading: false, includeTools: tools.map(tool => tool.name),
      headers: Object.fromEntries(relay.server.headers.map(header => [header.name, header.value])) } } : {} }), { mode: 0o600, flag: 'wx' });
    let proxy;
    try { proxy = readProxyPrefs(); } catch { /* Standalone protocol fixtures have no Electron settings. */ }
    const turnInstructions = ordinaryCanvas && tools.some(tool => tool.name === DRAMA_ANALYSIS_TOOL)
      ? [instructions, '本轮已绑定用户要续接的全剧资产任务。请优先直接调用 ' + DRAMA_ANALYSIS_TOOL
        + '，action、unitId、path、payload 都是顶层工具参数，taskId 可省略。先用 status 查看任务，按 recovery 的原文和草稿要求修订。submit 的 payload 使用对象。'].join('\n')
      : instructions;
    rpc = new WorkBuddyCanvasRpc(entry.hostExe, nativeCanvasWorkBuddyArgs(entry, requestedModel, mcpFile, input.reasoningEffort, turnInstructions, restricted), store.workspace,
      buildNativeAccountEnv('workbuddy', buildWorkBuddyEnv('', process.env, proxy)), dependencies.launch);
    const connection = rpc;
    // During setup a lost connection can leave non-RPC work pending. After the prompt
    // starts, let its RPC settle so a buffered final reply survives a subsequent exit.
    connection.onError = error => { if (!active) controller.abort(error); };
    const seenRequests = new Set<string>();
    const serve = async (frame: WorkBuddyFrame) => {
      const params = frame.params || {}, id = frame.id!;
      if (!active || params.sessionId !== sessionId) { connection.respondError(id, 'No active canvas turn for this session'); return; }
      if (frame.method !== 'session/request_permission') {
        status('WorkBuddy 请求了暂不支持的交互；请直接在聊天中说明需要的信息');
        connection.respondError(id, 'This host supports permission requests only. Ask the user in your text response.'); return;
      }
      const permission = acpPermission(params.options, restricted);
      const tool = object(params.toolCall) ? params.toolCall : {};
      if (!permission.canRequest) {
        if (assetWriting) previewDeniedOperation = requestedOperation(tool);
        connection.respond(id, permission.response());
        return;
      }
      wait(true);
      try {
        status('正在核对本轮 WorkBuddy 操作授权');
        const approved = await abortable(input.onApproval({ id: `workbuddy:${String(id)}`,
          kind: tool.kind === 'edit' || tool.kind === 'delete' ? 'file' : 'command',
          description: `${String(tool.title || 'WorkBuddy 请求执行操作')}\n工作目录：${store.workspace}\n${JSON.stringify(tool.rawInput || tool.locations || {}).slice(0, 12000)}` }), controller.signal);
        connection.respond(id, permission.response(approved));
      } finally { wait(false); }
    };
    connection.onFrame = frame => {
      if (controller.signal.aborted) return;
      if (frame.method && frame.id !== undefined) {
        const key = `${typeof frame.id}:${String(frame.id)}`;
        if (seenRequests.has(key)) { controller.abort(new Error('WorkBuddy 重复发送了审批请求')); return; }
        seenRequests.add(key);
        void serve(frame).catch(error => { if (!controller.signal.aborted) controller.abort(error); });
        return;
      }
      const params = frame.params;
      if (frame.method !== 'session/update' || !active || !object(params) || params.sessionId !== sessionId || !object(params.update)) return;
      const update = params.update;
      if (historyUpdate(params, update) || object(update._meta) && update._meta['codebuddy.ai/memberEvent']) return;
      const kind = update.sessionUpdate;
      const meta = object(update._meta) ? update._meta : {};
      const owner = typeof meta['codebuddy.ai/conversationRequestId'] === 'string' ? meta['codebuddy.ai/conversationRequestId'] : undefined;
      if (kind === 'user_message_chunk') {
        const id = update.messageId || meta['codebuddy.ai/messageId'];
        const receipt = typeof id === 'string' ? steerReceipts.get(id) : undefined;
        if (receipt) {
          if (owner && ownerRequestId && owner !== ownerRequestId) return;
          if (meta['codebuddy.ai/messageId'] && meta['codebuddy.ai/messageId'] !== id) return;
          receipt({ owner });
          return;
        }
      }
      ownerRequestId ??= owner;
      if (!promptAccepted && ['user_message_chunk', 'agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(String(kind))) {
        promptAccepted = true;
        if (steer) input.onSteerReady?.(steer);
        input.onPromptSubmitted?.();
      }
      if (kind === 'user_message_chunk') return;
      if (['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(String(kind))) markSkillsProvided();
      if (kind === 'agent_message_chunk' && object(update.content) && update.content.type === 'text' && typeof update.content.text === 'string') {
        const delta = update.content.text;
        reply.append(delta, update.messageId || (object(update._meta) && update._meta['codebuddy.ai/messageId']));
        if (reply.receivedCharacters > 8 * 1024 * 1024) { controller.abort(new Error('WorkBuddy 回复过大')); return; }
        if (delta) { deadline?.progress(); input.onEvent({ type: 'content-delta', delta }); }
      } else if (kind === 'agent_thought_chunk') { deadline?.progress(); status('WorkBuddy 正在思考'); }
      else if (kind === 'tool_call' || kind === 'tool_call_update') {
        if (kind === 'tool_call') reply.startTool();
        deadline?.progress(); status(`WorkBuddy 正在执行：${String(update.title || '工具操作').slice(0, 120)}`);
      }
      else if (kind === 'interruption_request') { status('WorkBuddy 需要更多信息；请在聊天中补充'); }
    };
    const initialized = await abortable(connection.request('initialize', { protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } }), controller.signal);
    if (initialized.protocolVersion !== 1) throw new Error('本机 WorkBuddy ACP 协议版本不兼容，请更新官方 CLI');
    const capabilities = object(initialized.agentCapabilities) ? initialized.agentCapabilities : {};
    if (relay && (!object(capabilities.mcpCapabilities) || capabilities.mcpCapabilities.http !== true)) throw new Error('此 WorkBuddy CLI 不支持 HTTP 画布工具，请更新官方 CLI');
    if (saved && capabilities.loadSession !== true) throw new Error('此 WorkBuddy CLI 不支持恢复会话，原记录已保留，请更新 CLI');
    let response = await abortable(connection.request(saved ? 'session/load' : 'session/new', {
      ...(saved ? { sessionId: saved.nativeThreadId } : {}), cwd: store.workspace, mcpServers: [],
    }), controller.signal);
    sessionId = resolveAcpSessionId(saved, response.sessionId, 'WorkBuddy 恢复了不同会话，本轮未发送，原记录已保留。');
    if (relay) {
      status('正在连接 WorkBuddy 画布工具');
      await abortable(relay.listed, controller.signal);
    }
    const changeModel = requestedModel && requestedModel !== 'auto' && (!object(response.models) || response.models.currentModelId !== requestedModel)
      ? requestedModel : undefined;
    if (input.reasoningEffort !== undefined) {
      response = await abortable(applyWorkBuddyReasoning(connection, sessionId, input.reasoningEffort, response, controller.signal, changeModel), controller.signal);
    } else if (changeModel) {
      if (input.contextWindow !== undefined) {
        response = await abortable(connection.request('session/set_config_option', { sessionId, configId: 'model', value: requestedModel }), controller.signal);
        assertWorkBuddyModel(response, changeModel);
      } else {
        const applied = await abortable(connection.request('session/set_model', { sessionId, modelId: changeModel }), controller.signal);
        // Older ACP versions return an empty success. Newer CLIs echo the effective ID.
        if (applied.modelId !== undefined && applied.modelId !== changeModel) throw new Error('WorkBuddy 未确认模型切换，本轮未发送');
      }
    }
    if (input.contextWindow !== undefined) {
      response = await abortable(applyWorkBuddyContext(connection, sessionId, input.contextWindow, response, controller.signal), controller.signal);
      if (input.reasoningEffort !== undefined) assertWorkBuddyReasoning(response, input.reasoningEffort);
    }
    if (requestedModel && requestedModel !== 'auto' && (input.contextWindow !== undefined || input.reasoningEffort !== undefined)) {
      assertWorkBuddyModel(response, requestedModel);
    }
    controller.signal.throwIfAborted();
    const hasContext = !!(input.hostContext || !input.execution && (input.selectedNodeIds?.length || saved && !assetWriting) || skills.length);
    const prompt: unknown[] = [{ type: 'text', text: input.message }, ...(hasContext ? [{ type: 'resource', resource: {
      uri: 'oxlyc://canvas/current-turn', mimeType: 'text/plain', text: [
        input.hostContext,
        !input.execution && !assetWriting && host.selection,
        `Current selected Skills: ${skills.map(skill => skill.name).join(', ') || '(none)'}. Only these selections apply to this turn.`,
        ...(!restricted ? skills.map(skill => `Skill ${skill.name}: ${skill.path}. Resolve relative references/scripts/assets from its containing directory.`) : []),
      ].filter(Boolean).join('\n'),
    } }] : []), ...acpSkillAttachments(skills, pagedSkill, restricted)];
    if (!object(capabilities.promptCapabilities) || capabilities.promptCapabilities.embeddedContext !== true) {
      throw new Error('此 WorkBuddy CLI 不支持 Skill 上下文，请更新官方 CLI');
    }
    // session/new persists even an empty ACP session (verified against the installed official CLI).
    // Bind before prompting so cancellation or a model error can still resume its actual native history.
    store.write(sessionId, toolsHash);
    const canSteer = input.onSteerReady && await abortable(connection.supportsSteering(dependencies.steerProbeTimeoutMs), controller.signal);
    controller.signal.throwIfAborted();
    active = true; clearTimeout(setupTimer); restartDeadline(); status('WorkBuddy 正在准备回复');
    if (canSteer) steer = async (messageId, text) => {
      if (!active || controller.signal.aborted) throw new Error('WorkBuddy 本轮已结束');
      if (steerReceipts.has(messageId)) throw new Error('这条补充正在等待 WorkBuddy 确认');
      const timeout = dependencies.steerTimeoutMs ?? 30_000;
      const delivered = new Promise<{ owner?: string } | null>(resolve => steerReceipts.set(messageId, resolve));
      const timer = setTimeout(() => steerReceipts.get(messageId)?.(null), timeout);
      try {
        const ack = await connection.request('session/steer', {
          sessionId, ...(ownerRequestId && { expectedRequestId: ownerRequestId }),
          clientUserMessageId: messageId, contentBlocks: [{ type: 'text', text }],
        }, timeout);
        if (ack.steered !== true) throw new Error('WorkBuddy 未接收这条补充，消息仍在队列中');
        // A successful RPC can be a buffer acknowledgement only. Require the live
        // message echo even when an older CLI omits the owning request ID.
        if (typeof ack.ownerRequestId === 'string' && ack.ownerRequestId) {
          ownerRequestId ??= ack.ownerRequestId;
          if (ack.ownerRequestId !== ownerRequestId) throw new Error('WorkBuddy 返回了不同轮次的追加回执，请核对本轮回复');
        }
        const receipt = await delivered;
        if (!receipt || (receipt.owner && ownerRequestId && receipt.owner !== ownerRequestId)) {
          throw new Error('WorkBuddy 尚未确认在本轮读到这条补充，请核对本轮回复');
        }
        ownerRequestId ??= receipt.owner;
      } finally { clearTimeout(timer); steerReceipts.delete(messageId); }
    };
    const promptResult = connection.request('session/prompt', { sessionId, prompt });
    const result = await abortable(promptResult, controller.signal);
    controller.signal.throwIfAborted();
    if (result.stopReason === 'cancelled') {
      if (previewDeniedOperation) throw new Error(`写词助手请求${previewDeniedOperation}，超出预览范围。助手已中断，未返回成品。请重试写词或切换写词模型。`);
      throw new Error(assetWriting ? '写词会话提前结束，未返回完整提示词。可重试写词或选择其他写词模型。' : '已停止');
    }
    if (result.stopReason && result.stopReason !== 'end_turn') throw new Error(`WorkBuddy 提前结束了本轮（${String(result.stopReason)}）`);
    markSkillsProvided();
    if (object(result.usage) && typeof result.usage.inputTokens === 'number' && typeof result.usage.outputTokens === 'number') {
      usage = { promptTokens: result.usage.inputTokens, completionTokens: result.usage.outputTokens,
        totalTokens: typeof result.usage.totalTokens === 'number' ? result.usage.totalTokens : result.usage.inputTokens + result.usage.outputTokens };
    }
    active = false;
    return { text: reply.text, ...(usage ? { usage } : {}) };
  } finally {
    input.onSteerReady?.(null);
    for (const settle of steerReceipts.values()) settle(null);
    steerReceipts.clear();
    clearTimeout(setupTimer); deadline?.clear(); controller.abort(); release(); relay?.close();
    input.signal.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', stopConnection);
    rpc?.close();
    try { if (rpc) await rpc.stopped; } finally {
      if (mcpFile) fs.rmSync(mcpFile, { force: true });
    }
  }
}
