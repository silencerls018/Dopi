import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import { readProxyPrefs } from '../../proxySettings';
import type { NativeCanvasResult } from '../../shared/nativeCanvas';
import { isDramaAssetWritingTurn, isDramaDraftThread, needsFinalDramaReply } from '../../shared/dramaSkill';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { acpAbortable as abortable } from './acpRpc';
import { replyWaitNotice } from './replyWaitNotice';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { resolveConfiguredWorkBuddyEntry } from '../workbuddyAgent/service';
import { buildWorkBuddyEnv } from '../workbuddyAgent/workerLaunch';
import type { WorkBuddyEntry } from '../workbuddyAgent/installationDiscovery';
import { createCanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { WorkBuddyCanvasRpc, type WorkBuddyFrame } from './workbuddyRpc';
import { resolveWorkBuddyDefaultModel } from './workbuddyModel';
import { canvasSelectionContext, nativeCanvasTaskGuidance } from './taskGuidance';
import { canvasGuideInstructions } from './canvasGuide';
import { assetPreviewTools } from './assetPreviewTools';
import { acpSkillAttachments, providerCanvasTools } from './providerCanvasTools';
import { applyWorkBuddyReasoning } from './workbuddyReasoning';
import { applyWorkBuddyContext } from './workbuddyContext';
import { withWorkBuddyModelCatalog } from './modelCatalog';
import { AcpReplyText } from './acpReplyText';
import { countWritingCharacters, withWritingCharacterCount } from './workbuddyWritingTools';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';

type Json = Record<string, unknown>;
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
type Dependencies = { resolveEntry?: typeof resolveConfiguredWorkBuddyEntry; launch?: RpcLaunch;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number;
  resolveDefaultModel?: typeof resolveWorkBuddyDefaultModel };

export function nativeCanvasWorkBuddyArgs(entry: WorkBuddyEntry, model?: string, mcpFile?: string, reasoningEffort = 'medium', instructions?: string, feedback = false): string[] {
  return [...(entry.runtimeScript ? [entry.runtimeScript] : []), '--acp',
    '--tools', feedback ? 'Read,Glob,Grep' : 'Read,Write,Edit,Bash,Glob,Grep', '--permission-mode', 'default',
    '--strict-mcp-config', '--mcp-config', mcpFile || '{"mcpServers":{}}', '--allowedTools', 'mcp__oxlyc_canvas__*',
    '--setting-sources', 'none', '--settings', '{"disableAllHooks":true,"enabledPlugins":{}}', '--effort', reasoningEffort,
    ...(model && model !== 'auto' ? ['--model', model] : []), '--append-system-prompt', instructions ?? [
      'You are the native WorkBuddy agent in the Oxlyc canvas. The provided oxlyc_canvas MCP tools can read and edit the current canvas when the task requires it.',
      nativeCanvasTaskGuidance,
      'Canvas and media generation must use these tools. The canvas host applies the current task authorization and cost notices; never bypass its tools using shell or external services.',
      'Use only the isolated current working directory for scripts and deliverables. Never edit application storage, project files or chat mappings using shell.',
      'Only the current turn supplies selected nodes and manual Skills. If no selection is attached this turn, none is selected. Built-in creative Skills may separately be loaded when available and relevant under the discovery rules above.',
      'Native command permissions for required Skill scripts are handled by the host task policy. Keep file outputs in this workspace and report absolute paths.',
    ].join('\n')];
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (object(value)) return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
function historyUpdate(params: Json, update: Json): boolean {
  for (const meta of [params._meta, update._meta]) {
    if (!object(meta)) continue;
    if (meta['codebuddy.ai/historyReplay'] !== undefined) return true;
    const nested = meta['codebuddy.ai'];
    if (object(nested) && (nested.mode === 'history' || nested.historyReplay !== undefined)) return true;
  }
  return false;
}

/** One native ACP session, actual scoped MCP execution, no Hermes decision/provider layer. */
export async function runWorkBuddyCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<NativeCanvasResult> {
  if (input.signal.aborted) throw new Error('已停止');
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = (dependencies.resolveEntry || resolveConfiguredWorkBuddyEntry)();
  if (!entry) throw new Error('未找到本机 WorkBuddy 官方 CLI，请在模型连接中安装并登录');
  const identity = { ...input, agent: 'workbuddy' as const };
  // Script breakdowns have their own execution scope. Asset previews use a fresh
  // drama thread with inline rules or a bound writing Skill supplied as an ACP resource.
  const assetWriting = isDramaAssetWritingTurn(input);
  const ordinaryCanvas = !input.execution && !input.scope && !isDramaDraftThread(input.threadId);
  const instructions = input.execution?.instructions ?? (assetWriting
    ? ['本次为素材库预览编写当前资产的图片提示词。按任务规则或所选 Skill 读取相对路径参考、使用所需脚本。脚本限在本轮隔离工作目录内，禁止通过命令修改应用存储、项目文件和聊天映射。',
      `当 Skill 或用户要求核对字符数时，直接调用 ${countWritingCharacters}，texts 数组中每项放一个版本的完整原文。根据返回的 counts 对照本轮要求，修改后重新计数。计数全程使用此工具，无需 Bash、Python 或临时文件。`,
      '把交给图片模型的完整成品直接作为本轮最终回复，保留原有语言、格式和换行。预览界面会接收这段原文。'].join('\n')
    : ordinaryCanvas ? [canvasGuideInstructions,
      `任务有明确字符数要求时，用 oxlyc_canvas_run 调用 ${countWritingCharacters}，参数 texts 可一次核对多个候选稿，无需运行终端命令。`,
    ].join('\n') : undefined);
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
  let ownerRequestId: string | undefined;
  const steerReceipts = new Map<string, (delivered: boolean) => void>();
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
    const baseClient = () => input.execution?.mcpClient || withWorkBuddyModelCatalog(createClient());
    const ordinaryTools = ordinaryCanvas ? providerCanvasTools(identity, () => withWritingCharacterCount(createClient())) : undefined;
    const pagedSkill = await ordinaryTools?.pagedSkillInstruction(skills);
    const mcp = ordinaryTools?.client ?? (assetWriting ? withWritingCharacterCount(input.execution?.mcpClient ?? assetPreviewTools(input, baseClient)) : baseClient());
    const tools = await abortable(mcp.listTools(), controller.signal);
    const toolsHash = createHash('sha256').update(canonical([...tools].sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
    // ACP load preserves the last session model. Resolve the CLI's public default metadata
    // explicitly when switching a resumed conversation back to the UI's "auto" choice.
    const requestedModel = saved && (!input.model || input.model === 'auto')
      ? await abortable((dependencies.resolveDefaultModel || resolveWorkBuddyDefaultModel)(entry, controller.signal), controller.signal) : input.model;
    // ACP reconnects the supplied MCP catalog on every load; unlike Codex dynamicTools it can refresh in place.
    relay = await abortable(createWorkBuddyMcpRelay(mcp, tools, controller.signal, (name, started) => {
      wait(started); if (started) {
        reply.startTool();
        status(name === countWritingCharacters ? 'WorkBuddy 正在核对提示词字符数' : `WorkBuddy 正在使用画布工具：${name}`);
      }
    }), controller.signal);
    controller.signal.throwIfAborted();
    mcpFile = path.join(path.dirname(store.workspace), `workbuddy-mcp-${randomUUID()}.json`);
    // CLI 2.182 advertises HTTP ACP MCP, but strict CLI config takes precedence over
    // session/new.mcpServers. Use its documented per-process config, as the official CLI expects.
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { oxlyc_canvas: { type: 'http', url: relay.server.url,
      // The two ordinary entry points must be callable without CLI ToolSearch.
      defer_loading: false, includeTools: tools.map(tool => tool.name),
      headers: Object.fromEntries(relay.server.headers.map(header => [header.name, header.value])) } } }), { mode: 0o600, flag: 'wx' });
    let proxy;
    try { proxy = readProxyPrefs(); } catch { /* Standalone protocol fixtures have no Electron settings. */ }
    const turnInstructions = ordinaryCanvas && tools.some(tool => tool.name === DRAMA_ANALYSIS_TOOL)
      ? [instructions, '本轮已绑定用户要续接的全剧资产任务。请优先直接调用 ' + DRAMA_ANALYSIS_TOOL
        + '，action、unitId、path、payload 都是顶层工具参数，taskId 可省略。先用 status 查看任务，按 recovery 的原文和草稿要求修订。submit 的 payload 使用对象。'].join('\n')
      : instructions;
    rpc = new WorkBuddyCanvasRpc(entry.hostExe, nativeCanvasWorkBuddyArgs(entry, requestedModel, mcpFile, input.reasoningEffort, turnInstructions, !!input.assetFeedback), store.workspace,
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
      const options = Array.isArray(params.options) ? params.options.filter(object) : [];
      const allow = options.find(option => option.kind === 'allow_once' && typeof option.optionId === 'string');
      const deny = options.find(option => option.kind === 'reject_once' && typeof option.optionId === 'string');
      const tool = object(params.toolCall) ? params.toolCall : {};
      const operation = tool.kind === 'execute' ? '执行本机命令' : tool.kind === 'edit' || tool.kind === 'delete' ? '修改文件' : '工具操作';
      if (!allow) {
        if (assetWriting) previewDeniedOperation = operation;
        connection.respond(id, { outcome: { outcome: 'cancelled' } }); return;
      }
      wait(true);
      try {
        status('正在核对本轮 WorkBuddy 操作授权');
        const approved = await abortable(input.onApproval({ id: `workbuddy:${String(id)}`,
          kind: tool.kind === 'edit' || tool.kind === 'delete' ? 'file' : 'command',
          description: `${String(tool.title || 'WorkBuddy 请求执行操作')}\n工作目录：${store.workspace}\n${JSON.stringify(tool.rawInput || tool.locations || {}).slice(0, 12000)}` }), controller.signal);
        const option = approved ? allow : deny;
        if (assetWriting && !approved) previewDeniedOperation = operation;
        connection.respond(id, { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } });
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
      if (!ownerRequestId && object(update._meta) && typeof update._meta['codebuddy.ai/conversationRequestId'] === 'string') {
        ownerRequestId = update._meta['codebuddy.ai/conversationRequestId'];
      }
      const kind = update.sessionUpdate;
      if (!promptAccepted && ['user_message_chunk', 'agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(String(kind))) {
        promptAccepted = true;
        input.onPromptSubmitted?.();
      }
      if (kind === 'user_message_chunk') {
        const id = update.messageId || (object(update._meta) && update._meta['codebuddy.ai/messageId']);
        if (typeof id === 'string') steerReceipts.get(id)?.(true);
        return;
      }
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
    if (!object(capabilities.mcpCapabilities) || capabilities.mcpCapabilities.http !== true) throw new Error('此 WorkBuddy CLI 不支持 HTTP 画布工具，请更新官方 CLI');
    if (saved && capabilities.loadSession !== true) throw new Error('此 WorkBuddy CLI 不支持恢复会话，原记录已保留，请更新 CLI');
    let response = await abortable(connection.request(saved ? 'session/load' : 'session/new', {
      ...(saved ? { sessionId: saved.nativeThreadId } : {}), cwd: store.workspace, mcpServers: [],
    }), controller.signal);
    status('正在连接 WorkBuddy 画布工具');
    await abortable(relay.listed, controller.signal);
    sessionId = saved?.nativeThreadId || (typeof response.sessionId === 'string' ? response.sessionId : '');
    if (!sessionId) throw new Error('WorkBuddy 未返回原生会话标识');
    const changeModel = requestedModel && requestedModel !== 'auto' && (!object(response.models) || response.models.currentModelId !== requestedModel)
      ? requestedModel : undefined;
    if (input.reasoningEffort !== undefined) {
      response = await abortable(applyWorkBuddyReasoning(connection, sessionId, input.reasoningEffort, response, controller.signal, changeModel), controller.signal);
    } else if (changeModel) {
      if (input.contextWindow !== undefined) {
        response = await abortable(connection.request('session/set_config_option', { sessionId, configId: 'model', value: requestedModel }), controller.signal);
        const modelConfig = Array.isArray(response.configOptions) ? response.configOptions.find(row => object(row) && row.id === 'model') : undefined;
        if (!object(modelConfig) || modelConfig.currentValue !== requestedModel) throw new Error('WorkBuddy 未确认模型切换，本轮未发送');
      } else await abortable(connection.request('session/set_model', { sessionId, modelId: requestedModel }), controller.signal);
    }
    if (input.contextWindow !== undefined) await abortable(applyWorkBuddyContext(connection, sessionId, input.contextWindow, response, controller.signal), controller.signal);
    controller.signal.throwIfAborted();
    const hasContext = !!(input.hostContext || !input.execution && input.selectedNodeIds?.length || skills.length);
    const prompt: unknown[] = [{ type: 'text', text: input.message }, ...(hasContext ? [{ type: 'resource', resource: {
      uri: 'oxlyc://canvas/current-turn', mimeType: 'text/plain', text: [
        input.hostContext,
        !input.execution && !assetWriting && canvasSelectionContext(input.selectedNodeIds),
        `Current selected Skills: ${skills.map(skill => skill.name).join(', ') || '(none)'}. Only these selections apply to this turn.`,
        ...skills.map(skill => `Skill ${skill.name}: ${skill.path}. Resolve relative references/scripts/assets from its containing directory.`),
      ].filter(Boolean).join('\n'),
    } }] : []), ...acpSkillAttachments(skills, pagedSkill)];
    if (!object(capabilities.promptCapabilities) || capabilities.promptCapabilities.embeddedContext !== true) {
      throw new Error('此 WorkBuddy CLI 不支持 Skill 上下文，请更新官方 CLI');
    }
    // session/new persists even an empty ACP session (verified against the installed official CLI).
    // Bind before prompting so cancellation or a model error can still resume its actual native history.
    store.write(sessionId, toolsHash);
    const canSteer = input.onSteerReady && await abortable(connection.supportsSteering(), controller.signal);
    controller.signal.throwIfAborted();
    active = true; clearTimeout(setupTimer); restartDeadline(); status('WorkBuddy 正在准备回复');
    const promptResult = connection.request('session/prompt', { sessionId, prompt });
    if (canSteer) input.onSteerReady?.(async (messageId, text) => {
      if (!active || controller.signal.aborted) throw new Error('WorkBuddy 本轮已结束');
      const delivered = new Promise<boolean>(resolve => steerReceipts.set(messageId, resolve));
      try {
        const ack = await connection.request('session/steer', {
          sessionId, ...(ownerRequestId && { expectedRequestId: ownerRequestId }),
          clientUserMessageId: messageId, contentBlocks: [{ type: 'text', text }],
        });
        if (ack.steered !== true) throw new Error('WorkBuddy 未接收这条补充，消息仍在队列中');
        // Current CLI acknowledges buffering first, then echoes the ID when the model
        // receives the message. Older implementations only return { steered: true }.
        if (typeof ack.ownerRequestId === 'string') {
          ownerRequestId ??= ack.ownerRequestId;
          if (ack.ownerRequestId !== ownerRequestId || !await delivered) {
            throw new Error('WorkBuddy 尚未确认在本轮读到这条补充');
          }
        }
      } finally { steerReceipts.delete(messageId); }
    });
    const result = await abortable(promptResult, controller.signal);
    controller.signal.throwIfAborted();
    if (result.stopReason === 'cancelled') {
      if (previewDeniedOperation) throw new Error(`写词预览中断。本轮请求的“${previewDeniedOperation}”未获授权。可重试写词或选择其他写词模型。`);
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
    for (const settle of steerReceipts.values()) settle(false);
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
