import { createHash } from 'node:crypto';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import type { NativeCanvasResult } from '../../shared/nativeCanvas';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { replyWaitNotice } from './replyWaitNotice';
import { needsFinalDramaReply } from '../../shared/dramaSkill';
import { AcpReplyText } from './acpReplyText';
import { createCanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore, resolveAcpSessionId } from './sessionStore';
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { canvasTurnInstructions } from './taskGuidance';
import { TraeCanvasRpc, assertTraeCapabilities, traeAbortable, traeConfig, traeObject, traeOptions,
  initializeTrae, readTraeMetadata, discoverTraeCanvasEntry, type resolveTraeCanvasEntry, traeIsolationArgs, TRAE_INSTALL_MESSAGE, type TraeFrame, type TraeJson } from './traeAcp';
import { traeCanvasModels } from './traeModelInventory';
import { acpSkillAttachments, providerCanvasTools } from './providerCanvasTools';
import { restrictNativeTools } from './canvasToolPolicy';
import { acpPermission } from './acpPermission';
import { acpSteering } from './acpSteering';

type Dependencies = { resolveEntry?: typeof resolveTraeCanvasEntry; readMetadata?: typeof readTraeMetadata; launch?: RpcLaunch;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number };

/** Native TRAE CLI ACP sessions; never routes through Hermes or the SOLO desktop internal RPC. */
export async function runTraeCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<NativeCanvasResult> {
  if (input.signal.aborted) throw new Error('已停止');
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = dependencies.resolveEntry ? dependencies.resolveEntry() : await discoverTraeCanvasEntry();
  input.signal.throwIfAborted();
  if (input.contextWindow !== undefined) throw new Error('TRAE CLI 未提供上下文窗口调节，本轮未发送');
  if (!entry) throw new Error(TRAE_INSTALL_MESSAGE);
  const identity = { ...input, agent: 'trae' as const };
  const releaseTurn = input.execution?.beginTurn() || (dependencies.beginTurn || beginCanvasAssistantTurn)(identity,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  let released = false;
  const release = () => { if (!released) { released = true; releaseTurn(); } };
  const controller = new AbortController();
  controller.signal.addEventListener('abort', release, { once: true });
  const abort = () => controller.abort(new Error('已停止'));
  input.signal.addEventListener('abort', abort, { once: true });
  let rpc: TraeCanvasRpc | undefined, relay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined;
  const reply = new AcpReplyText(needsFinalDramaReply(input));
  const admission = acpSteering(input, controller.signal);
  let active = false, sessionId = '', waiting = 0, lastStatus = '';
  let deadline: ReturnType<typeof replyWaitNotice> | undefined;
  const status = (label: string) => { if (label !== lastStatus && !controller.signal.aborted) { lastStatus = label; input.onEvent({ type: 'runtime-status', label }); } };
  const restartDeadline = () => {
    deadline?.clear();
    if (active && !waiting && !controller.signal.aborted) deadline = replyWaitNotice('TRAE', status, dependencies.timeoutMs);
  };
  const wait = (starting: boolean) => { waiting = Math.max(0, waiting + (starting ? 1 : -1)); restartDeadline(); };
  const setupTimer = setTimeout(() => controller.abort(new Error('连接 TRAE 超时，请检查本机 CLI 登录和代理设置')),
    Math.min(dependencies.timeoutMs ?? 60_000, 60_000));
  const stop = () => {
    if (active && sessionId) rpc?.notify('session/cancel', { sessionId });
    rpc?.close(controller.signal.reason instanceof Error ? controller.signal.reason : undefined);
  };
  controller.signal.addEventListener('abort', stop, { once: true });
  try {
    const store = nativeCanvasSessionStore(identity), saved = store.read();
    const skills = prepareNativeCanvasSkills(nativePromptSkills(input), store.workspace);
    let skillsProvided = false;
    const markSkills = () => {
      if (skillsProvided) return; skillsProvided = true;
      if (!pagedSkill) for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
    };
    status(saved ? '正在恢复 TRAE 对话' : '正在连接本机 TRAE');
    const metadata = await traeAbortable((dependencies.readMetadata || readTraeMetadata)(entry, store.workspace,
      { signal: controller.signal, launch: dependencies.launch, timeoutMs: dependencies.timeoutMs }), controller.signal);
    const catalog = traeCanvasModels(metadata);
    const selectedModel = input.model && input.model !== 'auto' ? catalog.find(model => model.id === input.model)
      : catalog.find(model => model.isDefault);
    if (!selectedModel) throw new Error('TRAE 未提供所选模型或有效默认模型，请刷新模型列表');
    const effort = input.reasoningEffort ?? selectedModel.defaultReasoningEffort;
    if (effort !== undefined && !selectedModel.reasoningEfforts?.includes(effort)) throw new Error('TRAE 所选模型不支持此推理强度');
    const hostTools = providerCanvasTools(input, () => (dependencies.createMcpClient || createCanvasMcpClient)(identity, controller.signal));
    const mcp = hostTools.client;
    const pagedSkill = await hostTools.pagedSkillInstruction(skills);
    const tools = await traeAbortable(mcp.listTools(), controller.signal);
    const toolsHash = createHash('sha256').update(JSON.stringify([...tools].sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
    relay = await traeAbortable(createWorkBuddyMcpRelay(mcp, tools, controller.signal, (name, started) => {
      wait(started);
      if (started) { if (active) admission.started(); reply.startTool(); status(`TRAE 正在使用画布工具：${name}`); }
    }), controller.signal);
    controller.signal.throwIfAborted();
    rpc = new TraeCanvasRpc(entry.hostExe, store.workspace,
      [...traeIsolationArgs(), ...metadata.configArgs, '--permission-mode', 'default', '-c', 'approval_policy="on-request"',
        '-c', 'default_permissions=":workspace"', '-c', `model=${JSON.stringify(selectedModel.id)}`,
        ...(effort === undefined ? [] : ['-c', `model_reasoning_effort=${JSON.stringify(effort)}`]), 'acp', 'serve'],
      buildNativeAccountEnv('trae'), dependencies.launch);
    const connection = rpc;
    connection.onError = error => controller.abort(error);
    const seenRequests = new Set<string>();
    const serve = async (frame: TraeFrame) => {
      const params = frame.params || {}, id = frame.id!;
      if (!active || params.sessionId !== sessionId) { connection.respondError(id, 'No active canvas turn for this session'); return; }
      if (frame.method !== 'session/request_permission') {
        connection.respondError(id, 'Only permission requests are supported. Ask the user in the chat response.'); return;
      }
      admission.started();
      const permission = acpPermission(params.options, restrictNativeTools(input));
      if (!permission.canRequest) { connection.respond(id, permission.response()); return; }
      const tool = traeObject(params.toolCall) ? params.toolCall : {};
      wait(true);
      try {
        status('正在核对本轮 TRAE 操作授权');
        const approved = await traeAbortable(input.onApproval({ id: `trae:${String(id)}`,
          kind: tool.kind === 'edit' || tool.kind === 'delete' || tool.kind === 'read' ? 'file' : 'command',
          description: `${String(tool.title || 'TRAE 请求执行操作')}\n工作目录：${store.workspace}\n${JSON.stringify(tool.rawInput || tool.locations || {}).slice(0, 12000)}` }), controller.signal);
        connection.respond(id, permission.response(approved));
      } finally { wait(false); }
    };
    connection.onFrame = frame => {
      if (controller.signal.aborted) return;
      if (frame.method && frame.id !== undefined) {
        const key = `${typeof frame.id}:${String(frame.id)}`;
        if (seenRequests.has(key)) { controller.abort(new Error('TRAE 重复发送了审批请求')); return; }
        seenRequests.add(key); void serve(frame).catch(error => controller.abort(error)); return;
      }
      const params = frame.params;
      if (frame.method !== 'session/update' || !active || !traeObject(params) || params.sessionId !== sessionId || !traeObject(params.update)) return;
      const update = params.update;
      if (['agent_thought_chunk', 'agent_message_chunk', 'tool_call', 'tool_call_update'].includes(String(update.sessionUpdate))
        || (update.sessionUpdate === 'user_message_chunk' && traeObject(update.content) && update.content.text === input.message)) admission.started();
      if (update.sessionUpdate === 'agent_message_chunk' && traeObject(update.content) && update.content.type === 'text' && typeof update.content.text === 'string') {
        markSkills(); const delta = update.content.text; reply.append(delta, update.messageId);
        if (reply.receivedCharacters > 8 * 1024 * 1024) { controller.abort(new Error('TRAE 回复过大')); return; }
        if (delta) { deadline?.progress(); input.onEvent({ type: 'content-delta', delta }); }
      } else if (update.sessionUpdate === 'agent_thought_chunk') {
        markSkills(); deadline?.progress(); status('TRAE 正在思考');
      } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        if (update.sessionUpdate === 'tool_call') reply.startTool();
        markSkills(); deadline?.progress(); status(`TRAE 正在执行：${String(update.title || '工具操作').slice(0, 120)}`);
      }
    };
    const initialized = await traeAbortable(initializeTrae(connection), controller.signal);
    assertTraeCapabilities(initialized, !!saved);
    const steering = traeObject(initialized._meta) ? initialized._meta.steering : undefined;
    let session = await traeAbortable(connection.request(saved ? 'session/load' : 'session/new', {
      ...(saved ? { sessionId: saved.nativeThreadId } : {}), cwd: store.workspace, mcpServers: [relay.server],
    }), controller.signal);
    // ACP owns MCP initialization. Some versions discover tools lazily after session/prompt;
    // waiting for tools/list here would deadlock those versions. Every actual call still passes the scoped relay.
    sessionId = resolveAcpSessionId(saved, session.sessionId, 'TRAE 返回了不同的恢复会话标识，本轮未发送，原记录已保留。');
    const setConfig = async (config: TraeJson, value: string, label: string) => {
      if (!traeOptions(config).some(option => option.value === value)) throw new Error(`TRAE 未提供所选${label}，请刷新模型列表`);
      const response = await traeAbortable(connection.request('session/set_config_option', { sessionId, configId: config.id, value }), controller.signal);
      session = { ...session, ...response };
      const confirmed = Array.isArray(response.configOptions) && response.configOptions.some(item => traeObject(item) && item.id === config.id && item.currentValue === value);
      if (!confirmed) throw new Error(`TRAE 未确认${label}切换，本轮未发送`);
    };
    const modelConfig = traeConfig(session, 'model');
    if (modelConfig) await setConfig(modelConfig, selectedModel.id, '模型');
    else if (traeObject(session.models) && Array.isArray(session.models.availableModels)
      && session.models.availableModels.some(model => traeObject(model) && model.modelId === selectedModel.id)) {
      await traeAbortable(connection.request('session/set_model', { sessionId, modelId: selectedModel.id }), controller.signal);
    } else throw new Error('TRAE ACP 未提供可验证的模型选择能力，请更新 CLI');
    if (effort !== undefined) {
      const config = traeConfig(session, 'effort');
      if (!config) throw new Error('TRAE ACP 未提供推理强度选项，本轮未发送；请更新 CLI');
      await setConfig(config, effort, '推理强度');
    }
    const mode = traeConfig(session, 'mode');
    if (mode) await setConfig(mode, 'default', '审批模式');
    else if (traeObject(session.modes) && Array.isArray(session.modes.availableModes)) {
      if (!session.modes.availableModes.some(value => traeObject(value) && value.id === 'default')) throw new Error('TRAE 未提供默认审批模式');
      await traeAbortable(connection.request('session/set_mode', { sessionId, modeId: 'default' }), controller.signal);
    }
    if ((modelConfig && traeConfig(session, 'model')?.currentValue !== selectedModel.id)
      || (effort !== undefined && traeConfig(session, 'effort')?.currentValue !== effort)) {
      throw new Error('TRAE 最终返回的模型或推理强度与选择不一致，本轮未发送');
    }
    const context = input.execution?.instructions ?? hostTools.previewInstructions ?? (restrictNativeTools(input)
      ? [hostTools.instructions, hostTools.selection,
        `Current selected Skills: ${skills.map(skill => skill.name).join(', ') || '(none)'}. Only this turn's selections apply.`] : [
      'You are the native TRAE CLI agent in the Oxlyc canvas. Use the supplied oxlyc_canvas MCP tools for canvas operations.',
      hostTools.instructions,
      'Paid media generation must use those tools and the current host task policy, including cost notices; never bypass them with native media, shell or external services.',
      'Use the isolated current working directory for file work and deliverables. Never edit application storage, project files or chat mappings with native file/command tools.',
      hostTools.selection,
      `Current selected Skills: ${skills.map(skill => skill.name).join(', ') || '(none)'}. These are manual attachments for this turn; earlier manual selections are not active. Built-in creative Skills remain available on demand.`,
      ...skills.map(skill => `Skill ${skill.name}: ${skill.path}. Resolve references/scripts/assets from its containing folder. Native command permissions are handled by the host task policy.`),
    ]).join('\n');
    const prompt = [{ type: 'text', text: input.message }, { type: 'resource', resource: {
      uri: 'oxlyc://canvas/current-turn', mimeType: 'text/plain', text: canvasTurnInstructions(context, input.hostContext),
    } }, ...acpSkillAttachments(skills, pagedSkill, restrictNativeTools(input))];
    controller.signal.throwIfAborted();
    store.write(sessionId, toolsHash);
    active = true; clearTimeout(setupTimer); restartDeadline(); status('TRAE 正在准备回复');
    if (traeObject(steering) && steering.supported === true) {
      admission.configure(async (_messageId, message) => {
        controller.signal.throwIfAborted();
        if (!active) throw new Error('TRAE 当前轮次已结束');
        const result = await traeAbortable(connection.request('_session/steering', {
          sessionId, prompt: [{ type: 'text', text: message }],
          _meta: { steering: { idleBehavior: 'promptRequired' } },
        }), controller.signal);
        if (result.outcome !== 'injected') throw new Error('TRAE 未确认将补充消息加入本轮');
      });
    }
    const result = await traeAbortable(connection.request('session/prompt', { sessionId, prompt }), controller.signal);
    active = false;
    await admission.finish();
    controller.signal.throwIfAborted();
    if (result.stopReason === 'cancelled') throw new Error('已停止');
    if (result.stopReason && result.stopReason !== 'end_turn') throw new Error(`TRAE 提前结束了本轮（${String(result.stopReason)}）`);
    const text = reply.text;
    if (!text.trim()) throw new Error('TRAE 未返回回复正文；原生会话已保留，请检查账号状态后重试');
    markSkills();
    const usage = traeUsage(result);
    return { text, ...(usage ? { usage } : {}) };
  } finally {
    admission.close();
    clearTimeout(setupTimer); deadline?.clear(); controller.abort(); release(); relay?.close();
    input.signal.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', stop);
    rpc?.close(); if (rpc) await rpc.stopped;
  }
}

function traeUsage(result: TraeJson): NativeCanvasResult['usage'] {
  const usage = traeObject(result.usage) ? result.usage : {};
  if (typeof usage.inputTokens !== 'number' || typeof usage.outputTokens !== 'number') return undefined;
  return { promptTokens: usage.inputTokens, completionTokens: usage.outputTokens,
    totalTokens: typeof usage.totalTokens === 'number' ? usage.totalTokens : usage.inputTokens + usage.outputTokens };
}
