import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import type { NativeCanvasResult } from '../../shared/nativeCanvas';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { resolveAntigravityAgentEntry } from '../antigravityAgent/workerLaunch';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { replyWaitNotice } from './replyWaitNotice';
import { needsFinalDramaReply } from '../../shared/dramaSkill';
import { AcpReplyText } from './acpReplyText';
import { createCanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { prepareNativeCanvasSkills } from './skillWorkspace';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { canvasTurnInstructions, nativeCanvasTaskGuidance } from './taskGuidance';
import { GeminiCanvasRpc, assertGeminiCapabilities, geminiAbortable, geminiConfig, geminiObject, geminiOptions,
  initializeGemini, type GeminiFrame, type GeminiJson } from './geminiAcp';
import { geminiModelOptions, selectGeminiConfig } from './geminiSelection';
import { withNativeModelCatalog } from './modelCatalog';

type Dependencies = { resolveEntry?: typeof resolveAntigravityAgentEntry; launch?: RpcLaunch;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number };

/** Gemini is served by the installed Antigravity ACP agent, not Gemini CLI or the Hermes provider bridge. */
export async function runGeminiCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<NativeCanvasResult> {
  if (input.signal.aborted) throw new Error('已停止');
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = (dependencies.resolveEntry || resolveAntigravityAgentEntry)();
  if (!entry) throw new Error('未找到 Antigravity 官方 CLI（agy），请在模型连接中安装并登录');
  const identity = { ...input, agent: 'gemini' as const };
  const releaseTurn = input.execution?.beginTurn() || (dependencies.beginTurn || beginCanvasAssistantTurn)(identity,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  let released = false;
  const release = () => { if (!released) { released = true; releaseTurn(); } };
  const controller = new AbortController();
  controller.signal.addEventListener('abort', release, { once: true });
  const abort = () => controller.abort(new Error('已停止'));
  input.signal.addEventListener('abort', abort, { once: true });
  let rpc: GeminiCanvasRpc | undefined, relay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined;
  const reply = new AcpReplyText(needsFinalDramaReply(input));
  let active = false, sessionId = '', waiting = 0, lastStatus = '';
  const followups = new Set<Promise<void>>();
  const receipts = new Map<string, { text: string; accept(): void; reject(error: unknown): void }>();
  let followupFailure: unknown;
  let lastFollowupResult: GeminiJson | undefined;
  let deadline: ReturnType<typeof replyWaitNotice> | undefined;
  const status = (label: string) => { if (label !== lastStatus && !controller.signal.aborted) { lastStatus = label; input.onEvent({ type: 'runtime-status', label }); } };
  const restartDeadline = () => {
    deadline?.clear();
    if (active && !waiting && !controller.signal.aborted) deadline = replyWaitNotice('Gemini（Antigravity）', status, dependencies.timeoutMs);
  };
  const wait = (starting: boolean) => { waiting = Math.max(0, waiting + (starting ? 1 : -1)); restartDeadline(); };
  const setupTimer = setTimeout(() => controller.abort(new Error('连接 Antigravity 超时，请检查本机 CLI 登录和代理设置')),
    Math.min(dependencies.timeoutMs ?? 60_000, 60_000));
  const stop = () => {
    if (active && sessionId) rpc?.notify('session/cancel', { sessionId });
    rpc?.close(controller.signal.reason instanceof Error ? controller.signal.reason : undefined);
  };
  controller.signal.addEventListener('abort', stop, { once: true });
  try {
    const store = nativeCanvasSessionStore(identity), saved = store.read();
    const skills = prepareNativeCanvasSkills(input.skills, store.workspace);
    let skillsProvided = false;
    const markSkills = () => {
      if (skillsProvided) return; skillsProvided = true;
      for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
    };
    status(saved ? '正在恢复 Gemini（Antigravity）对话' : '正在连接本机 Antigravity');
    const mcp = input.execution?.mcpClient || withNativeModelCatalog((dependencies.createMcpClient || createCanvasMcpClient)(identity, controller.signal));
    const tools = await geminiAbortable(mcp.listTools(), controller.signal);
    const toolsHash = createHash('sha256').update(JSON.stringify([...tools].sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
    relay = await geminiAbortable(createWorkBuddyMcpRelay(mcp, tools, controller.signal, (name, started) => {
      wait(started);
      if (started) { reply.startTool(); status(`Gemini 正在使用画布工具：${name}`); }
    }), controller.signal);
    controller.signal.throwIfAborted();
    rpc = new GeminiCanvasRpc(entry.hostExe, store.workspace, buildNativeAccountEnv('antigravity'), dependencies.launch);
    const connection = rpc;
    connection.onError = error => controller.abort(error);
    const seenRequests = new Set<string>();
    const serve = async (frame: GeminiFrame) => {
      const params = frame.params || {}, id = frame.id!;
      if (!active || params.sessionId !== sessionId) { connection.respondError(id, 'No active canvas turn for this session'); return; }
      if (frame.method !== 'session/request_permission') {
        connection.respondError(id, 'Only permission requests are supported. Ask the user in the chat response.'); return;
      }
      const options = Array.isArray(params.options) ? params.options.filter(geminiObject) : [];
      const allow = options.find(option => option.kind === 'allow_once' && typeof option.optionId === 'string');
      const deny = options.find(option => option.kind === 'reject_once' && typeof option.optionId === 'string');
      if (!allow) { connection.respond(id, { outcome: { outcome: 'cancelled' } }); return; }
      const tool = geminiObject(params.toolCall) ? params.toolCall : {};
      wait(true);
      try {
        status('正在核对本轮 Antigravity 操作授权');
        const approved = await geminiAbortable(input.onApproval({ id: `gemini:${String(id)}`,
          kind: tool.kind === 'edit' || tool.kind === 'delete' || tool.kind === 'read' ? 'file' : 'command',
          description: `${String(tool.title || 'Antigravity 请求执行操作')}\n工作目录：${store.workspace}\n${JSON.stringify(tool.rawInput || tool.locations || {}).slice(0, 12000)}` }), controller.signal);
        const option = approved ? allow : deny;
        connection.respond(id, { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } });
      } finally { wait(false); }
    };
    connection.onFrame = frame => {
      if (controller.signal.aborted) return;
      if (frame.method && frame.id !== undefined) {
        const key = `${typeof frame.id}:${String(frame.id)}`;
        if (seenRequests.has(key)) { controller.abort(new Error('Antigravity 重复发送了审批请求')); return; }
        seenRequests.add(key); void serve(frame).catch(error => controller.abort(error)); return;
      }
      const params = frame.params;
      if (frame.method !== 'session/update' || !active || !geminiObject(params) || params.sessionId !== sessionId || !geminiObject(params.update)) return;
      const update = params.update;
      if (update.sessionUpdate === 'user_message_chunk' && geminiObject(update.content) && typeof update.content.text === 'string') {
        const receivedText = update.content.text;
        const receipt = [...receipts.values()].find(value => value.text === receivedText);
        receipt?.accept(); return;
      }
      if (update.sessionUpdate === 'agent_message_chunk' && geminiObject(update.content) && update.content.type === 'text' && typeof update.content.text === 'string') {
        markSkills(); const delta = update.content.text; reply.append(delta, update.messageId);
        if (reply.receivedCharacters > 8 * 1024 * 1024) { controller.abort(new Error('Antigravity 回复过大')); return; }
        if (delta) { deadline?.progress(); input.onEvent({ type: 'content-delta', delta }); }
      } else if (update.sessionUpdate === 'agent_thought_chunk') {
        markSkills(); deadline?.progress(); status('Gemini 正在思考');
      } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        if (update.sessionUpdate === 'tool_call') reply.startTool();
        markSkills(); deadline?.progress(); status(`Gemini 正在执行：${String(update.title || '工具操作').slice(0, 120)}`);
      }
    };
    const caps = assertGeminiCapabilities(await geminiAbortable(initializeGemini(connection), controller.signal), !!saved);
    const vendor = geminiObject(caps._meta) && caps._meta.antigravity;
    const systemAppend = geminiObject(vendor) && geminiObject(vendor.systemPrompt) && vendor.systemPrompt.append === true;
    const context = canvasTurnInstructions(input.execution?.instructions ?? [
      'You are the native Antigravity agent in the Oxlyc canvas, using the user-selected model. Use the supplied oxlyc_canvas MCP tools for canvas operations.',
      nativeCanvasTaskGuidance,
      'Paid media generation must use those tools and the current host task policy, including cost notices; never bypass them with native media, shell or external services.',
      'Use the isolated current working directory for file work and deliverables. Never edit application storage, project files or chat mappings with native file/command tools.',
      `Current selected node IDs: ${JSON.stringify(input.selectedNodeIds || [])}. Read the current canvas before changing it.`,
      `Current selected Skills: ${skills.map(skill => skill.name).join(', ') || '(none)'}. These are manual attachments for this turn; earlier manual selections are not active. Built-in creative Skills remain available on demand.`,
      ...skills.map(skill => `Skill ${skill.name}: ${skill.path}. Resolve references/scripts/assets from its containing folder. Native command permissions are handled by the host task policy.`),
    ].join('\n'), input.hostContext);
    let session = await geminiAbortable(connection.request(saved ? 'session/load' : 'session/new', {
      ...(systemAppend ? { _meta: { antigravity: { systemPrompt: { append: context } } } } : {}),
      ...(saved ? { sessionId: saved.nativeThreadId } : {}), cwd: store.workspace, mcpServers: [relay.server],
    }), controller.signal);
    // Official agy 1.5.7 eagerly lists the session's HTTP MCP tools before session/new resolves.
    // Keep an explicit readiness gate on both new/load so a prompt cannot outrun tool discovery.
    await geminiAbortable(relay.listed, controller.signal);
    sessionId = saved?.nativeThreadId || (typeof session.sessionId === 'string' ? session.sessionId : '');
    if (!sessionId) throw new Error('Antigravity 未返回原生会话标识');
    const models = geminiModelOptions(session);
    const requested = input.model && input.model !== 'auto' ? input.model : geminiConfig(session, 'model')?.currentValue;
    if (typeof requested !== 'string' || !models.some(model => model.value === requested)) throw new Error('请从 Antigravity ACP 实际提供的模型中选择');
    session = await geminiAbortable(selectGeminiConfig(connection, sessionId, 'model', requested), controller.signal);
    if (input.reasoningEffort !== undefined) {
      if (!geminiOptions(geminiConfig(session, 'thought_level')).some(option => option.value === input.reasoningEffort)) {
        throw new Error('此 Antigravity 模型不支持所选推理强度，请刷新模型列表');
      }
      session = await geminiAbortable(selectGeminiConfig(connection, sessionId, 'thought_level', input.reasoningEffort), controller.signal);
    }
    // Keep native approval mode explicit on cold resume; never inherit accept-edits from a previous client.
    if (geminiConfig(session, 'mode')) {
      session = await geminiAbortable(selectGeminiConfig(connection, sessionId, 'mode', 'default'), controller.signal);
    }
    if (geminiConfig(session, 'model')?.currentValue !== requested
      || (input.reasoningEffort !== undefined && geminiConfig(session, 'thought_level')?.currentValue !== input.reasoningEffort)) {
      throw new Error('Antigravity 返回的最终模型或推理强度与选择不一致，本轮未发送');
    }
    const prompt = [{ type: 'text', text: input.message }, ...(systemAppend ? [] : [{ type: 'resource', resource: {
      uri: 'oxlyc://canvas/current-turn', mimeType: 'text/plain', text: context,
    } }]), ...skills.map(skill => ({ type: 'resource', resource: { uri: pathToFileURL(skill.path).href, mimeType: 'text/markdown', text: skill.content } }))];
    controller.signal.throwIfAborted();
    store.write(sessionId, toolsHash);
    active = true; clearTimeout(setupTimer); restartDeadline(); status('Gemini 正在准备回复');
    const initialPrompt = connection.request('session/prompt', { sessionId, prompt });
    input.onSteerReady?.((messageId, message) => {
      if (!active || controller.signal.aborted) return Promise.reject(new Error('本轮已结束，消息仍保留在队列中'));
      let accepted = false;
      const acknowledgement = new Promise<void>((resolve, reject) => {
        receipts.set(messageId, { text: message, accept: () => { accepted = true; receipts.delete(messageId); resolve(); },
          reject: error => { receipts.delete(messageId); reject(error); } });
      });
      // ACP keeps the same native session alive. The user-message echo is the acceptance receipt.
      const operation = connection.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: message }] }).then(result => {
        if (result.stopReason !== 'end_turn') throw new Error(`Antigravity 补充请求未完成（${String(result.stopReason || 'unknown')}）`);
        lastFollowupResult = result; receipts.get(messageId)?.accept();
      }).catch(error => {
        if (accepted) followupFailure = error;
        receipts.get(messageId)?.reject(error);
      }).finally(() => { followups.delete(operation); });
      followups.add(operation);
      return acknowledgement;
    });
    const firstResult = await geminiAbortable(initialPrompt, controller.signal);
    while (followups.size) await geminiAbortable(Promise.all([...followups]), controller.signal);
    if (followupFailure) throw followupFailure;
    const result = lastFollowupResult || firstResult;
    controller.signal.throwIfAborted();
    if (result.stopReason === 'cancelled') throw new Error('已停止');
    if (result.stopReason && result.stopReason !== 'end_turn') throw new Error(`Antigravity 提前结束了本轮（${String(result.stopReason)}）`);
    const text = reply.text;
    if (!text.trim()) throw new Error('Antigravity 未返回回复正文；原生会话已保留，请检查账号状态后重试');
    markSkills(); active = false;
    const usage = geminiUsage(lastFollowupResult || result);
    return { text, ...(usage ? { usage } : {}) };
  } finally {
    input.onSteerReady?.(null);
    for (const receipt of receipts.values()) receipt.reject(new Error('补充发送未确认，本轮连接已结束'));
    receipts.clear();
    clearTimeout(setupTimer); deadline?.clear(); controller.abort(); release(); relay?.close();
    input.signal.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', stop);
    rpc?.close(); if (rpc) await rpc.stopped;
  }
}

function geminiUsage(result: GeminiJson): NativeCanvasResult['usage'] {
  const usage = geminiObject(result.usage) ? result.usage : {};
  if (typeof usage.inputTokens !== 'number' || typeof usage.outputTokens !== 'number') return undefined;
  return { promptTokens: usage.inputTokens, completionTokens: usage.outputTokens,
    totalTokens: typeof usage.totalTokens === 'number' ? usage.totalTokens : usage.inputTokens + usage.outputTokens };
}
