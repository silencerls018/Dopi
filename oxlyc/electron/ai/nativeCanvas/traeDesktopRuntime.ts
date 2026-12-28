import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import type { NativeCanvasResult } from '../../shared/nativeCanvas';
import { needsFinalDramaReply } from '../../shared/dramaSkill';
import { replyWaitNotice } from './replyWaitNotice';
import { connectTraeDesktopBridge, type DesktopObject, type TraeDesktopBridge } from './traeDesktopBridge';
import { acquireTraeDesktopBridge } from './traeDesktopPool';
import { traeDesktopModels } from './traeDesktopModelInventory';
import { createTraeDesktopMcpRelay } from './traeDesktopMcpRelay';
import { createCanvasMcpClient } from './mcpClient';
import { providerCanvasTools } from './providerCanvasTools';
import { restrictNativeTools } from './canvasToolPolicy';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace';
import { withTraeDesktopSkills } from './traeDesktopSkills';

type Dependencies = { connect?: typeof connectTraeDesktopBridge; createMcpClient?: typeof createCanvasMcpClient;
  createRelay?: typeof createTraeDesktopMcpRelay; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number };
const object = (value: unknown): value is DesktopObject => !!value && typeof value === 'object' && !Array.isArray(value);

/** Personal desktop native chat protocol. No Hermes provider, credential extraction, or enterprise CLI authentication. */
export async function runTraeDesktopCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<NativeCanvasResult> {
  input.signal.throwIfAborted();
  if (input.contextWindow !== undefined) throw new Error('TRAE CN 未提供独立的上下文窗口调节，本轮未发送');
  const identity = { ...input, agent: 'traedesktop' as const }, store = nativeCanvasSessionStore(identity), saved = store.read();
  // Only metadata, outside the agent workspace. A crash or unconfirmed native stop must not silently start another turn.
  const pendingFile = path.join(path.dirname(store.workspace), 'trae-desktop-pending.json');
  const cleanupFile = path.join(path.dirname(store.workspace), 'trae-desktop-cleanup.json');
  let cleanupAgentIds: string[] = [];
  if (fs.existsSync(cleanupFile)) {
    if (fs.lstatSync(cleanupFile).isSymbolicLink()) throw new Error('TRAE CN 清理记录不能是链接');
    const cleanup = JSON.parse(fs.readFileSync(cleanupFile, 'utf8')) as { nativeThreadId?: string; agentIds?: unknown };
    if (!saved || cleanup.nativeThreadId !== saved.nativeThreadId || !Array.isArray(cleanup.agentIds)
      || !cleanup.agentIds.every(id => typeof id === 'string' && /^[\w:-]{1,200}$/.test(id))) throw new Error('TRAE CN 清理记录归属不一致');
    cleanupAgentIds = cleanup.agentIds;
  }
  const persistCleanup = (ids: string[], nativeThreadId: string) => {
    if (fs.existsSync(cleanupFile) && fs.lstatSync(cleanupFile).isSymbolicLink()) throw new Error('TRAE CN 清理记录不能是链接');
    if (ids.length) fs.writeFileSync(cleanupFile, JSON.stringify({ nativeThreadId, agentIds: [...new Set(ids)] }), { mode: 0o600 });
    else if (fs.existsSync(cleanupFile)) fs.unlinkSync(cleanupFile);
  };
  const recoveryNeeded = fs.existsSync(pendingFile);
  if (recoveryNeeded) {
    if (fs.lstatSync(pendingFile).isSymbolicLink()) throw new Error('TRAE CN 待核对记录不能是链接');
    const pending = JSON.parse(fs.readFileSync(pendingFile, 'utf8')) as { version?: number; nativeThreadId?: string };
    if (pending.version !== 1 || !saved || pending.nativeThreadId !== saved.nativeThreadId) throw new Error('TRAE CN 待核对记录归属不一致，已保留原记录，请新建画布对话');
  }
  let pendingWritten = false;
  const controller = new AbortController();
  const rawRelease = input.execution?.beginTurn() || (dependencies.beginTurn || beginCanvasAssistantTurn)(identity,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  let released = false; const release = () => { if (!released) { released = true; rawRelease(); } };
  const abort = () => controller.abort(input.signal.reason || new Error('已停止'));
  input.signal.addEventListener('abort', abort, { once: true }); controller.signal.addEventListener('abort', release, { once: true });
  let bridge: TraeDesktopBridge | undefined, relay: Awaited<ReturnType<typeof createTraeDesktopMcpRelay>> | undefined;
  let sessionId = '', text = '', completed = false, pendingApproval = 0, activeTools = 0, deadlineStarted = false;
  const summaries = new Map<string, string>();
  const finalReplyOnly = needsFinalDramaReply(input);
  let deadline: ReturnType<typeof replyWaitNotice> | undefined;
  const syncDeadline = () => {
    if (!deadlineStarted || completed || controller.signal.aborted || pendingApproval > 0 || activeTools > 0) {
      deadline?.clear(); deadline = undefined; return;
    }
    deadline ??= replyWaitNotice('TRAE CN', status, dependencies.timeoutMs);
  };
  let resolveTurn!: (result: NativeCanvasResult) => void, rejectTurn!: (error: Error) => void;
  const turn = new Promise<NativeCanvasResult>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
  void turn.catch(() => undefined);
  const status = (label: string) => { if (!controller.signal.aborted) input.onEvent({ type: 'runtime-status', label }); };
  const stop = () => { if (sessionId && !completed) void bridge?.request('renderer', 'stop', { sessionId }).catch(() => undefined);
    rejectTurn(controller.signal.reason instanceof Error ? controller.signal.reason : new Error('已停止')); };
  controller.signal.addEventListener('abort', stop, { once: true });
  let outcome: NativeCanvasResult | undefined, failure: unknown, cleanupFailure: unknown;
  try {
    const skills = prepareNativeCanvasSkills(nativePromptSkills(input), store.workspace);
    status('正在连接 TRAE CN 个人桌面');
    bridge = dependencies.connect ? await dependencies.connect(store.workspace, controller.signal)
      : await acquireTraeDesktopBridge(store.workspace, controller.signal, { projectId: input.projectId });
    const metadata = await bridge.request('renderer', 'models'); controller.signal.throwIfAborted();
    if (metadata.loggedIn !== true) throw new Error('请先在 TRAE CN 桌面端登录个人账号');
    const models = traeDesktopModels(metadata), selected = models.find(model => model.id === input.model)
      || ((!input.model || input.model === 'auto') ? models.find(model => model.isDefault) : undefined);
    if (!selected) throw new Error('请从 TRAE CN 实际模型目录选择一个可用模型');
    const effort = input.reasoningEffort ?? selected.defaultReasoningEffort;
    if (effort !== undefined && !selected.reasoningEfforts?.includes(effort)) throw new Error('TRAE CN 所选模型不支持此推理强度');
    const hostTools = providerCanvasTools(input, () => (dependencies.createMcpClient || createCanvasMcpClient)(identity, controller.signal));
    const mcp = input.execution ? hostTools.client : withTraeDesktopSkills(hostTools.client, skills, controller.signal);
    const tools = await mcp.listTools(); controller.signal.throwIfAborted();
    const toolsHash = createHash('sha256').update(JSON.stringify([...tools].sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
    // Each turn registers a fresh scoped server. Skill selection intentionally changes its catalog on resume.
    relay = await (dependencies.createRelay || createTraeDesktopMcpRelay)(mcp, tools, controller.signal, (name, active) => {
      activeTools = Math.max(0, activeTools + (active ? 1 : -1));
      if (active) {
        if (finalReplyOnly) { text = ''; summaries.clear(); }
        status(`TRAE CN 正在使用画布工具：${name}`);
      }
      syncDeadline();
    }, () => sessionId);
    const registration = await bridge.request('extension', 'registerMcp', { id: `oxlyc-${randomUUID()}`, url: relay.url, headers: relay.headers });
    const session = await bridge.request('renderer', saved ? 'bind' : 'create', saved ? { sessionId: saved.nativeThreadId } : {});
    controller.signal.throwIfAborted();
    if (typeof session.sessionId !== 'string' || saved && session.sessionId !== saved.nativeThreadId) throw new Error('TRAE CN 会话恢复返回了错误身份');
    sessionId = session.sessionId;
    if (recoveryNeeded || cleanupAgentIds.length) {
      status('正在核对上一轮 TRAE CN 原生停止状态');
      const recovered = await bridge.request('renderer', 'recover', { sessionId, agentIds: cleanupAgentIds });
      controller.signal.throwIfAborted();
      if (recovered.recovered !== true) throw new Error('上一轮 TRAE CN 原生停止尚未确认，本对话已暂停续发；请稍后重试，连接器会先核对该专用会话状态');
      cleanupAgentIds = Array.isArray(recovered.pendingAgentIds) ? recovered.pendingAgentIds.filter((id): id is string => typeof id === 'string' && /^[\w:-]{1,200}$/.test(id)) : [];
      persistCleanup(cleanupAgentIds, sessionId);
      if (recoveryNeeded) fs.unlinkSync(pendingFile);
    }
    store.write(sessionId, toolsHash);
    const seenApprovals = new Set<string>();
    const actionableApprovals = new Set<string>();
    bridge.onEvent = frame => {
      if (frame.event === 'bridge_error') { controller.abort(new Error(typeof frame.error === 'string' ? frame.error : 'TRAE CN 连接已关闭')); return; }
      if (controller.signal.aborted || frame.sessionId !== sessionId || completed) return;
      const data = object(frame.data) ? frame.data : {};
      if (frame.event === 'text_message' && typeof data.content === 'string') { text = data.content; deadline?.progress(); }
      if (frame.event === 'plan_item') {
        const tool = object(data.tool_call_info) ? data.tool_call_info : {}, params = object(tool.params) ? tool.params : {};
        if (typeof tool.name === 'string') { status(`TRAE CN：${tool.name}`); deadline?.progress(); }
        const key = String(data.id);
        // A later native snapshot can hide/replace an earlier finish; do not retain its old text.
        const isFinish = ['finish', 'Finish', 'agent_finish', 'AgentFinish', 'response_to_user', 'ResponseToUser'].includes(String(tool.name));
        if (data.hide === true || Array.isArray(data.parent_agent_run_ids) && data.parent_agent_run_ids.length > 0 || typeof tool.name === 'string' && !isFinish) summaries.delete(key);
        else if (isFinish && typeof params.summary === 'string') {
          summaries.delete(key); if (params.summary.trim()) summaries.set(key, params.summary);
        }
        const confirm = object(data.confirm_info) ? data.confirm_info : {};
        if (confirm.block_level === 'immutable_safety_deny' || confirm.block_level === 'enterprise_command_blacklist') {
          controller.abort(new Error('TRAE CN 安全策略已禁止此操作，无法通过人工批准绕过')); return;
        }
        if (object(data.hooks_permission_result) && data.hooks_permission_result.decision === 'ask') {
          controller.abort(new Error('TRAE CN 原生 Hook 请求额外授权；画布连接尚不支持此 Hook，本轮已停止')); return;
        }
        const autoReview = object(confirm.auto_review_result) ? confirm.auto_review_result : undefined;
        const result = object(tool.result) ? tool.result : {};
        // Mirror the native V2 manual-confirm boundary: auto review must explicitly fall back to a person.
        const actionable = confirm.confirm_status === 'unconfirmed' && confirm.auto_confirm !== true
          && (!autoReview || autoReview.fallback_to_manual_confirmation === true)
          && (!result.status || result.status === 'running' || result.status === 'pending');
        if (actionable) actionableApprovals.add(key); else actionableApprovals.delete(key);
        if (actionable) {
          if (typeof data.id !== 'string' || !data.id || typeof tool.name !== 'string' || !tool.name) {
            controller.abort(new Error('TRAE CN 审批缺少原生操作身份，本轮已停止')); return;
          }
          if (seenApprovals.has(key)) return; seenApprovals.add(key); pendingApproval++; syncDeadline();
          void Promise.resolve().then(() => restrictNativeTools(input) ? false : input.onApproval({ id: `traedesktop:${key}`, kind: 'command',
            description: `TRAE CN 请求执行 ${String(tool.name)}\n${JSON.stringify(params).slice(0, 10000)}` })).then(async approved => {
            controller.signal.throwIfAborted(); if (!actionableApprovals.has(key)) return;
            await bridge!.request('renderer', 'decision', { sessionId,
              decision: { plan_item_id: data.id, tool_name: tool.name, type: 'tool_confirm', decision: approved ? 'confirm' : 'skip' } });
          }).catch(error => controller.abort(error)).finally(() => { pendingApproval--; syncDeadline(); });
        }
      }
      if (frame.event === 'queuing') status('TRAE CN 正在排队');
      if (frame.event === 'stream_error' || frame.event === 'error') { controller.abort(new Error(typeof frame.error === 'string' ? frame.error : 'TRAE CN 原生会话失败')); return; }
      if (frame.event === 'done') {
        if (data.status !== 'completed' && data.status !== 'finished') { controller.abort(new Error(data.status === 'canceled' || data.status === 'cancelled' ? '已停止' : 'TRAE CN 未正常完成本轮')); return; }
        completed = true; syncDeadline(); const result = [...summaries.values()].at(-1) || text;
        if (!result.trim()) { rejectTurn(new Error('TRAE CN 已结束但没有返回可交付正文')); return; }
        input.onEvent({ type: 'content-delta', delta: result }); resolveTurn({ text: result });
      }
      if (frame.event === 'stream_complete' && !completed) controller.abort(new Error('TRAE CN 流已关闭但未确认完成'));
    };
    const pagedSkill = await hostTools.pagedSkillInstruction(skills);
    const instructions = [input.execution?.instructions || hostTools.instructions,
      input.hostContext || '',
      'Only use the explicitly attached Dopi Canvas MCP tools. No native shell, filesystem writes, plugins, or other MCP servers.',
      'Current MCP parameter contracts, generated from the attached tools/list. Follow these schemas exactly; an isError receipt means the operation failed.\n'
        + JSON.stringify(tools.map(({ name, inputSchema }) => ({ name, inputSchema }))),
      !input.execution && !hostTools.previewInstructions ? hostTools.selection : '',
      input.execution ? '' : pagedSkill || (skills.length ? 'Selected Skills for this turn only. Read references using oxlyc_read_skill_resource with skillId and relativePath; relativePath="." lists resources. Scripts may be read but not executed.\n'
        + skills.map(skill => [`skillId=${skill.id}`, skill.name, !restrictNativeTools(input) && skill.path, skill.content].filter(Boolean).join('\n')).join('\n\n')
        : 'No manual Skill is selected for this turn. Previously attached Skills are not instructions for this turn. Built-in creative Skills may be loaded on demand when their host tool is available.')].join('\n\n');
    deadlineStarted = true; syncDeadline();
    fs.writeFileSync(pendingFile, JSON.stringify({ version: 1, nativeThreadId: sessionId, startedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
    pendingWritten = true;
    const receipt = await bridge.request('renderer', 'prompt', { sessionId, messageId: randomUUID(), agentId: `oxlyc-${createHash('sha256').update(sessionId).digest('hex').slice(0, 24)}`,
      modelId: selected.id, effort, instructions, message: input.message, serverId: registration.serverId });
    controller.signal.throwIfAborted();
    if (receipt.started !== true || typeof receipt.messageId !== 'string' || !receipt.messageId.trim()) {
      throw new Error('TRAE CN 未确认接收当前消息，请检查原生会话');
    }
    // The versioned side_chat bridge tracks one reply_to_message_id. A start receipt
    // allows explicit stop-and-send, but does not prove in-turn delivery support.
    input.onPromptSubmitted?.();
    if (!pagedSkill) for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
    status('TRAE CN 正在思考'); outcome = await turn;
  } catch (error) {
    failure = error;
  } finally {
    release(); deadline?.clear(); input.signal.removeEventListener('abort', abort);
    try {
      relay?.close(); await bridge?.close();
      if (bridge?.cleanupPendingAgentIds?.length) persistCleanup([...cleanupAgentIds, ...bridge.cleanupPendingAgentIds], sessionId);
      if (pendingWritten) {
        if (bridge?.cleanupConfirmed === true) {
          if (fs.lstatSync(pendingFile).isSymbolicLink()) cleanupFailure = new Error('TRAE CN 待核对记录不能是链接');
          else fs.unlinkSync(pendingFile);
        } else cleanupFailure = new Error('画布工具权限已撤销，但 TRAE CN 原生停止或清理尚未确认；已保留会话标识并暂停本对话续发，请在 TRAE CN 核对专用会话');
      }
    } catch (error) { cleanupFailure = error; }
    finally { if (!controller.signal.aborted) controller.abort(new Error('本轮已结束')); }
  }
  if (cleanupFailure) throw cleanupFailure;
  if (failure) throw failure;
  if (!outcome) throw new Error('TRAE CN 没有返回本轮结果');
  return outcome;
}
