import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import type { NativeCanvasResult } from '../../shared/nativeCanvas';
import { assertCanvasContextWindow } from '../../shared/canvasContextWindow';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { replyWaitNotice } from './replyWaitNotice';
import { miniMaxAssetWriterThread, needsFinalDramaReply } from '../../shared/dramaSkill';
import { AcpReplyText } from './acpReplyText';
import { miniMaxDraftInstructions, watchBreakdownDelivery, withMiniMaxDraftSubmission } from './breakdownDeliveryFile';
import { createCanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore, resolveAcpSessionId } from './sessionStore';
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace';
import { restrictNativeTools } from './canvasToolPolicy';
import { acpPermission } from './acpPermission';
import { acpSteering } from './acpSteering';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { MiniMaxCanvasRpc, assertMiniMaxCapabilities, miniMaxAbortable, miniMaxConfig, miniMaxObject, miniMaxOptions,
  initializeMiniMax, authenticateMiniMax, resolveMiniMaxCanvasEntry, type MiniMaxFrame, type MiniMaxJson } from './minimaxAcp';
import { miniMaxContextWindow, miniMaxModelOptions } from './minimaxModelInventory';
import { providerCanvasTools } from './providerCanvasTools';

type Dependencies = { resolveEntry?: typeof resolveMiniMaxCanvasEntry; launch?: RpcLaunch;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number };

// A missing resource can also mean that reading the session failed. Only replace a
// writer after a successful, complete listing of its own workspace confirms absence.
async function writerSessionAbsent(rpc: MiniMaxCanvasRpc, cwd: string, id: string, signal: AbortSignal) {
  const page = await miniMaxAbortable(rpc.request('session/list', { cwd }), signal);
  return !page.nextCursor && Array.isArray(page.sessions)
    && page.sessions.every(row => miniMaxObject(row) && typeof row.sessionId === 'string' && row.sessionId !== id);
}

/** Uses the official MiniMax Code ACP CLI, with a new process and scoped MCP overlay for each turn. */
export async function runMiniMaxCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<NativeCanvasResult> {
  if (input.signal.aborted) throw new Error('已停止');
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = (dependencies.resolveEntry || resolveMiniMaxCanvasEntry)();
  if (!entry) throw new Error('未找到 MiniMax Code 官方 CLI（mcode），请在画布点击「安装」，完成后点击「登录」。');
  const identity = { ...input, agent: 'minimax' as const };
  const releaseTurn = input.execution?.beginTurn() || (dependencies.beginTurn || beginCanvasAssistantTurn)(identity,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  let released = false;
  const release = () => { if (!released) { released = true; releaseTurn(); } };
  const controller = new AbortController();
  controller.signal.addEventListener('abort', release, { once: true });
  const abort = () => controller.abort(new Error('已停止'));
  input.signal.addEventListener('abort', abort, { once: true });
  let rpc: MiniMaxCanvasRpc | undefined, relay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined;
  let systemPromptFile: string | undefined;
  const reply = new AcpReplyText(needsFinalDramaReply(input));
  const steering = acpSteering(input, controller.signal);
  let active = false, sessionId = '', waiting = 0, lastStatus = '';
  let deadline: ReturnType<typeof replyWaitNotice> | undefined;
  const status = (label: string) => { if (label !== lastStatus && !controller.signal.aborted) { lastStatus = label; input.onEvent({ type: 'runtime-status', label }); } };
  const restartDeadline = () => {
    deadline?.clear();
    if (active && !waiting && !controller.signal.aborted) deadline = replyWaitNotice('MiniMax Code', status, dependencies.timeoutMs);
  };
  const wait = (starting: boolean) => { waiting = Math.max(0, waiting + (starting ? 1 : -1)); restartDeadline(); };
  const setupTimer = setTimeout(() => controller.abort(new Error('连接 MiniMax Code 超时，请检查本机 CLI 登录和代理设置')),
    Math.min(dependencies.timeoutMs ?? 60_000, 60_000));
  const stop = () => {
    if (active && sessionId) rpc?.notify('session/cancel', { sessionId });
    rpc?.close(controller.signal.reason instanceof Error ? controller.signal.reason : undefined);
  };
  controller.signal.addEventListener('abort', stop, { once: true });
  try {
    const store = nativeCanvasSessionStore(identity);
    const projectWriter = !input.scope && input.threadId === miniMaxAssetWriterThread;
    let saved = store.read();
    const skills = prepareNativeCanvasSkills(nativePromptSkills(input), store.workspace);
    let promptAccepted = false;
    const markPromptAccepted = () => {
      if (promptAccepted) return;
      promptAccepted = true;
      steering.started();
      if (!pagedSkill) for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
    };
    status(saved ? '正在恢复 MiniMax Code 对话' : '正在连接本机 MiniMax Code');
    const restricted = restrictNativeTools(input);
    const hostTools = providerCanvasTools(input, () => {
      const client = (dependencies.createMcpClient || createCanvasMcpClient)(identity, controller.signal);
      return restricted ? client : withMiniMaxDraftSubmission(client, store.workspace);
    });
    const pagedSkill = restricted && await hostTools.pagedSkillInstruction(skills);
    const mcp = hostTools.client;
    const tools = await miniMaxAbortable(mcp.listTools(), controller.signal);
    const toolsHash = createHash('sha256').update(JSON.stringify([...tools].sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
    relay = await miniMaxAbortable(createWorkBuddyMcpRelay(mcp, tools, controller.signal, (name, started) => {
      wait(started);
      if (started) { if (active) markPromptAccepted(); reply.startTool(); status(`MiniMax Code 正在使用画布工具：${name}`); }
    }), controller.signal);
    controller.signal.throwIfAborted();
    const context = input.execution?.instructions ?? hostTools.previewInstructions ?? (restricted
      ? [hostTools.instructions, hostTools.selection] : [
      'You are the official MiniMax Code native agent in the Oxlyc canvas. Use the supplied oxlyc_canvas MCP tools for canvas operations.',
      hostTools.instructions,
      miniMaxDraftInstructions,
      'Paid media generation must use those tools and the current host task policy, including cost notices; never bypass them with native media, shell or external services.',
      'Use the isolated current working directory for file work and deliverables. Never edit application storage, project files or chat mappings with native file/command tools.',
      hostTools.selection,
    ]).join('\n');
    const skillHints = pagedSkill ? [pagedSkill] : skills.map(skill => restricted ? skill.content
      : `Read and apply this user-selected Skill for the current request: ${JSON.stringify(skill.path)}. Resolve its references/scripts/assets from its containing folder.`);
    const instructions = [context,
      ...(projectWriter ? ['这是本项目的资产写词会话。只使用本轮指定的资产资料、写词规则和附件。不要沿用之前资产的外观、要求或成品。'] : []),
      ...(input.hostContext ? [input.hostContext] : []),
      ...(!input.execution ? [`Current canvas-attached Skills: ${JSON.stringify(skills.map(skill => skill.name))}. Only this turn's canvas attachments apply; earlier canvas selections are not active.`
        + (restricted ? '' : ' Your native CLI may separately expose its configured extensions.'), ...skillHints] : []),
      ...(input.scope === 'drama' ? ['单项资产写词请在最终回复中直接提交成品提示词。场次拆分请直接回复完整 JSON。'] : []),
    ].join('\n');
    // MCode reads this process-scoped file at startup. session/prompt is the visible user message.
    const filename = path.join(os.tmpdir(), `dopi-minimax-turn-${randomUUID()}.txt`);
    fs.writeFileSync(filename, instructions, { flag: 'wx', mode: 0o600 });
    systemPromptFile = filename;
    rpc = new MiniMaxCanvasRpc(entry, store.workspace, buildNativeAccountEnv('minimax'), dependencies.launch, systemPromptFile);
    const connection = rpc;
    connection.onError = error => controller.abort(error);
    const seenRequests = new Set<string>();
    const serve = async (frame: MiniMaxFrame) => {
      const params = frame.params || {}, id = frame.id!;
      if (!active || params.sessionId !== sessionId) { connection.respondError(id, 'No active canvas turn for this session'); return; }
      if (frame.method !== 'session/request_permission') {
        connection.respondError(id, 'Only permission requests are supported. Ask the user in the chat response.'); return;
      }
      markPromptAccepted();
      const permission = acpPermission(params.options, restricted);
      if (!permission.canRequest) { connection.respond(id, permission.response()); return; }
      const tool = miniMaxObject(params.toolCall) ? params.toolCall : {};
      wait(true);
      try {
        status('正在核对本轮 MiniMax Code 操作授权');
        const approved = await miniMaxAbortable(input.onApproval({ id: `minimax:${String(id)}`,
          kind: tool.kind === 'edit' || tool.kind === 'delete' || tool.kind === 'read' ? 'file' : 'command',
          description: `${String(tool.title || 'MiniMax Code 请求执行操作')}\n工作目录：${store.workspace}\n${JSON.stringify(tool.rawInput || tool.locations || {}).slice(0, 12000)}` }), controller.signal);
        connection.respond(id, permission.response(approved));
      } finally { wait(false); }
    };
    connection.onFrame = frame => {
      if (controller.signal.aborted) return;
      if (frame.method && frame.id !== undefined) {
        const key = `${typeof frame.id}:${String(frame.id)}`;
        if (seenRequests.has(key)) { controller.abort(new Error('MiniMax Code 重复发送了审批请求')); return; }
        seenRequests.add(key); void serve(frame).catch(error => controller.abort(error)); return;
      }
      const params = frame.params;
      if (frame.method !== 'session/update' || !active || !miniMaxObject(params) || params.sessionId !== sessionId || !miniMaxObject(params.update)) return;
      const update = params.update;
      if (update.sessionUpdate === 'user_message_chunk' && miniMaxObject(update.content) && update.content.text === input.message) markPromptAccepted();
      if (update.sessionUpdate === 'agent_message_chunk' && miniMaxObject(update.content) && update.content.type === 'text' && typeof update.content.text === 'string') {
        markPromptAccepted(); const delta = update.content.text; reply.append(delta, update.messageId);
        if (reply.receivedCharacters > 8 * 1024 * 1024) { controller.abort(new Error('MiniMax Code 回复过大')); return; }
        if (delta) { deadline?.progress(); input.onEvent({ type: 'content-delta', delta }); }
      } else if (update.sessionUpdate === 'agent_thought_chunk') {
        markPromptAccepted(); deadline?.progress(); status('MiniMax Code 正在思考');
      } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        if (update.sessionUpdate === 'tool_call') reply.startTool();
        markPromptAccepted(); deadline?.progress(); status(`MiniMax Code 正在执行：${String(update.title || '工具操作').slice(0, 120)}`);
      }
    };
    const initialized = await miniMaxAbortable(initializeMiniMax(connection), controller.signal);
    const capabilities = assertMiniMaxCapabilities(initialized, !!saved);
    const extensions = miniMaxObject(initialized._meta) ? initialized._meta['minimax-code/extensions'] : undefined;
    await miniMaxAbortable(authenticateMiniMax(connection), controller.signal);
    const methods = miniMaxObject(capabilities.sessionCapabilities) ? capabilities.sessionCapabilities : {};
    const params = { cwd: store.workspace, mcpServers: [relay.server] };
    let session: MiniMaxJson;
    if (saved) {
      try {
        session = await miniMaxAbortable(connection.request(miniMaxObject(methods.resume) ? 'session/resume' : 'session/load',
          { ...params, sessionId: saved.nativeThreadId }), controller.signal);
      } catch (error) {
        if (!projectWriter || !miniMaxObject(methods.list) || !(error instanceof Error) || !('code' in error)
          || error.code !== -32002 || error.message !== 'Resource not found: ' + saved.nativeThreadId
          || !await writerSessionAbsent(connection, store.workspace, saved.nativeThreadId, controller.signal)) throw error;
        controller.signal.throwIfAborted();
        status('本机未找到原写词会话，正在为当前项目重新建立会话');
        saved = null;
        session = await miniMaxAbortable(connection.request('session/new', params), controller.signal);
      }
    } else session = await miniMaxAbortable(connection.request('session/new', params), controller.signal);
    // MCode registers a session MCP overlay here; tool discovery is lazy during prompt preparation.
    // Waiting for tools/list before session/prompt would deadlock the official client.
    sessionId = resolveAcpSessionId(saved, session.sessionId, 'MiniMax Code 恢复了不同会话，本轮未发送，原会话映射已保留。');
    const models = miniMaxModelOptions(session);
    const requested = input.model && input.model !== 'auto' ? input.model : miniMaxConfig(session, 'model')?.currentValue;
    if (typeof requested !== 'string' || !models.some(model => model.value === requested)) throw new Error('请从 MiniMax Code ACP 实际提供的模型中选择');
    // MCode returns the full configuration. Never use a previous snapshot to confirm an empty reply.
    const setOption = async (configId: string, value: string, label: string) => {
      session = await miniMaxAbortable(connection.request('session/set_config_option', { sessionId, configId, value }), controller.signal);
      if (miniMaxConfig(session, configId)?.currentValue !== value) throw new Error(`MiniMax Code 未确认${label}，本轮未发送`);
    };
    if (miniMaxConfig(session, 'model')?.currentValue !== requested) await setOption('model', requested, '模型切换');
    const effortOptions = miniMaxOptions(miniMaxConfig(session, 'thinkingEffort'));
    // The UI's reset omits effort. On resume that must not silently reuse a prior high/max override.
    const effort = input.reasoningEffort ?? (effortOptions.some(option => option.value === 'default') ? 'default' : undefined);
    if (saved && input.reasoningEffort === undefined && effort === undefined && effortOptions.length) {
      throw new Error('此模型未提供原生默认推理选项，请选择推理强度后重试，以免沿用旧设置');
    }
    if (effort !== undefined) {
      if (!effortOptions.some(option => option.value === effort)) {
        throw new Error('此 MiniMax Code 模型不支持所选推理强度，请刷新模型列表');
      }
      await setOption('thinkingEffort', effort, '推理强度');
    }
    if (input.contextWindow !== undefined) {
      assertCanvasContextWindow(miniMaxContextWindow(session), input.contextWindow);
      await setOption('contextWindow', String(input.contextWindow), '上下文窗口');
    }
    // ACP permissionMode is process-scoped; each canvas turn owns this process. This does not save a user default.
    if (!miniMaxOptions(miniMaxConfig(session, 'permissionMode')).some(option => option.value === 'default')) throw new Error('MiniMax Code 未提供 Ask 审批模式，本轮未发送');
    await setOption('permissionMode', 'default', '审批模式');
    if (miniMaxConfig(session, 'model')?.currentValue !== requested
        || (effort !== undefined && miniMaxConfig(session, 'thinkingEffort')?.currentValue !== effort)
        || (input.contextWindow !== undefined && miniMaxConfig(session, 'contextWindow')?.currentValue !== String(input.contextWindow))) {
      throw new Error('MiniMax Code 返回的模型、推理强度或上下文窗口与选择不一致，本轮未发送');
    }
    const readDelivery = input.scope === 'drama' ? watchBreakdownDelivery(store.workspace) : undefined;
    const prompt = [{ type: 'text', text: input.message }];
    controller.signal.throwIfAborted();
    store.write(sessionId, toolsHash);
    active = true; clearTimeout(setupTimer); restartDeadline(); status('MiniMax Code 正在准备回复');
    if (miniMaxObject(extensions) && Array.isArray(extensions.methods) && extensions.methods.includes('mcode/session/steer')) {
      let confirmedTurnId: string | undefined;
      steering.configure(async (messageId, text) => {
        if (!active || controller.signal.aborted) throw new Error('MiniMax Code 本轮已结束');
        const response = await connection.request('mcode/session/steer', { sessionId, text, clientRequestId: messageId });
        if (response.mode !== 'steered' || typeof response.turnId !== 'string' || !response.turnId.trim()
          || (confirmedTurnId && response.turnId !== confirmedTurnId)) {
          throw new Error('MiniMax Code 未确认将补充加入本轮');
        }
        confirmedTurnId = response.turnId;
      });
    }
    const result = await miniMaxAbortable(connection.request('session/prompt', { sessionId, prompt }), controller.signal);
    active = false;
    await steering.finish();
    controller.signal.throwIfAborted();
    if (result.stopReason === 'cancelled') throw new Error('已停止');
    if (result.stopReason && result.stopReason !== 'end_turn') throw new Error(`MiniMax Code 提前结束了本轮（${String(result.stopReason)}）`);
    const text = readDelivery ? readDelivery(reply.text) : reply.text;
    if (!text.trim()) throw new Error('MiniMax Code 未返回回复正文；原生会话已保留，请检查账号状态后重试');
    markPromptAccepted();
    const usage = miniMaxUsage(result);
    return { text, ...(usage ? { usage } : {}) };
  } finally {
    active = false;
    steering.close();
    clearTimeout(setupTimer); deadline?.clear(); controller.abort(); release(); relay?.close();
    input.signal.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', stop);
    rpc?.close(); if (rpc) await rpc.stopped;
    if (systemPromptFile) await fs.promises.rm(systemPromptFile, { force: true }).catch(() => undefined);
  }
}

function miniMaxUsage(result: MiniMaxJson): NativeCanvasResult['usage'] {
  const usage = miniMaxObject(result.usage) ? result.usage : {};
  if (typeof usage.inputTokens !== 'number' || typeof usage.outputTokens !== 'number') return undefined;
  return { promptTokens: usage.inputTokens, completionTokens: usage.outputTokens,
    totalTokens: typeof usage.totalTokens === 'number' ? usage.totalTokens : usage.inputTokens + usage.outputTokens };
}
