import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import { CodexRpc, safeCodexError, type CodexRpcFrame, type RpcLaunch } from '../codexAgent/rpcClient';
import { resolveCodexAgentEntry } from '../codexAgent/service';
import { replyWaitNotice } from './replyWaitNotice';
import { createCanvasMcpClient, type CanvasMcpClient, type CanvasMcpResult } from './mcpClient';
import { nativeCanvasSessionStore, type NativeCanvasIdentity } from './sessionStore';
import type { NativeCanvasResult, NativeCanvasApprovalRequest, NativeCanvasSteer } from '../../shared/nativeCanvas';
import type { CanvasChatActivity } from '../../shared/canvasChat';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';
import { needsFinalDramaReply } from '../../shared/dramaSkill';
import { stopNativeCanvasProcess } from './processStop';
import { resolveNativeCanvasThreadConfig } from './config';
import { prepareNativeCanvasSkills } from './skillWorkspace';
import { canvasTurnInstructions, nativeCanvasTaskGuidance } from './taskGuidance';
import type { CanvasAssistantAttachment } from '../../shared/canvasAttachments';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { CREATIVE_SKILL_LOADER_TOOL, nativeCanvasToolCatalogUpgrade, nativeCanvasToolsHash } from './toolCatalogCompatibility';

export type NativeCanvasEvent = { type: 'content-delta'; delta: string } | { type: 'runtime-status'; label: string }
  | { type: 'skill-loaded'; skillId: string } | { type: 'canvas-activity'; activity: CanvasChatActivity };
export type NativeCanvasApproval = NativeCanvasApprovalRequest;
export type NativeCanvasUsage = NonNullable<NativeCanvasResult['usage']>;
export type NativeCanvasTurnInput = NativeCanvasIdentity & {
  assetFeedback?: import('../../shared/canvasAssetFeedback').AssetFeedbackMode;
  message: string; model?: string; reasoningEffort?: string; contextWindow?: number; skills: Array<{ id: string; name: string; path: string }>;
  selectedNodeIds?: string[];
  attachments?: CanvasAssistantAttachment[];
  /** Assembled by the host for native connectors with a separate instruction channel. */
  hostContext?: string;
  /** Internal host extension. Renderer IPC cannot supply executable callbacks. */
  execution?: { instructions: string; mcpClient: CanvasMcpClient; beginTurn(): () => void };
  signal: AbortSignal; onEvent(event: NativeCanvasEvent): void;
  onApproval(approval: NativeCanvasApproval): Promise<boolean>;
  onSteerReady?: (steer: NativeCanvasSteer | null) => void;
};
type Dependencies = {
  resolveEntry?: typeof resolveCodexAgentEntry; launch?: RpcLaunch;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number;
  createSkillRelay?: typeof createWorkBuddyMcpRelay;
};

/** Separate from the Hermes text provider: native execution stays enabled inside this chat's workspace. */
export function nativeCanvasCodexArgs(reasoningEffort = 'medium'): string[] {
  return ['app-server', '-c', 'model_provider="openai"', '-c', 'forced_login_method="chatgpt"',
    '-c', `model_reasoning_effort=${JSON.stringify(reasoningEffort)}`, '-c', 'notify=[]', '-c', 'project_doc_max_bytes=0',
    '-c', 'web_search="disabled"', '-c', 'sandbox_workspace_write.network_access=false',
    ...['apps', 'plugins', 'browser_use', 'computer_use', 'image_generation', 'multi_agent']
      .flatMap(feature => ['--disable', feature])];
}

function toolResponse(result: CanvasMcpResult) {
  const contentItems = (result.content || []).flatMap<{ type: 'inputText'; text: string } | { type: 'inputImage'; imageUrl: string }>(item => {
    if (item.type === 'text' && typeof item.text === 'string') return [{ type: 'inputText', text: item.text }];
    if (item.type === 'image' && typeof item.data === 'string' && typeof item.mimeType === 'string') {
      return [{ type: 'inputImage', imageUrl: `data:${item.mimeType};base64,${item.data}` }];
    }
    return [{ type: 'inputText', text: JSON.stringify(item) }];
  });
  return { contentItems: contentItems.length ? contentItems : [{ type: 'inputText', text: JSON.stringify(result) }], success: result.isError !== true };
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('已停止'));
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** No model call is made until turn/start; RPC fixtures exercise the complete lifecycle offline. */
export async function runNativeCanvasTurn(input: NativeCanvasTurnInput, dependencies: Dependencies = {}): Promise<{ text: string; usage?: NativeCanvasUsage }> {
  if (input.signal.aborted) throw new Error('已停止');
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = (dependencies.resolveEntry || resolveCodexAgentEntry)();
  if (!entry) throw new Error('未找到本机 Codex，请在模型连接中安装并登录');
  const release = input.execution?.beginTurn() || (dependencies.beginTurn || beginCanvasAssistantTurn)(input,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  const controller = new AbortController();
  const cancelConnection = () => controller.abort();
  input.signal.addEventListener('abort', cancelConnection, { once: true });
  let rpc: CodexRpc | undefined;
  let skillRelay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined;
  try {
    const store = nativeCanvasSessionStore(input);
    const preparedSkills = prepareNativeCanvasSkills(input.skills, store.workspace);
    const skills = preparedSkills.map(skill => ({ type: 'skill', name: skill.name, path: skill.path }));
    const saved = store.read();
    const mcp = input.execution?.mcpClient || (dependencies.createMcpClient || createCanvasMcpClient)(input, controller.signal);
    input.onEvent({ type: 'runtime-status', label: saved ? '正在恢复 Codex 对话' : '正在连接本机 Codex' });
    const setupDeadline = setTimeout(() => controller.abort(), 30_000);
    let tools;
    try { tools = await abortable(mcp.listTools(), controller.signal); }
    catch (error) { if (!input.signal.aborted && controller.signal.aborted) throw new Error('连接画布工具超时，请重启应用后重试', { cause: error }); throw error; }
    finally { clearTimeout(setupDeadline); }
    if (input.signal.aborted) throw new Error('已停止');
    const toolsHash = nativeCanvasToolsHash(tools);
    const catalogUpgrade = saved && !input.execution && !input.scope ? nativeCanvasToolCatalogUpgrade(tools, saved.toolsHash) : null;
    if (saved && saved.toolsHash !== toolsHash && !catalogUpgrade) throw new Error('画布工具已更新，请新建原生对话；原有对话记录已保留');
    // Codex persists dynamicTools at thread/start and cannot replace them on resume.
    // Retain the saved catalog and expose its new tools through the turn-scoped MCP relay.
    if (catalogUpgrade) skillRelay = await (dependencies.createSkillRelay || createWorkBuddyMcpRelay)(mcp,
      catalogUpgrade.relayTools, controller.signal);
    controller.signal.throwIfAborted();
    const connection = rpc = new CodexRpc(entry.hostExe, store.workspace, dependencies.launch,
      { args: nativeCanvasCodexArgs(input.reasoningEffort), clientName: 'oxlyc_native_canvas', detached: process.platform !== 'win32', stopProcess: stopNativeCanvasProcess });
    return await runSession(connection, mcp, tools, input, controller, dependencies.timeoutMs ?? 120_000, async () => {
      await connection.initialize();
      input.onEvent({ type: 'runtime-status', label: '正在准备画布专用连接' });
      const config = await resolveNativeCanvasThreadConfig(connection, store.workspace);
      // Canvas turns need the local execution environment. Drafts receive a
      // host-owned, read-only Skill and reference reader instead of a shell.
      const draft = input.scope === 'drama';
      if (!draft) {
        const environment = await connection.request('environment/status', { environmentId: 'local' });
        if (environment.status !== 'ready') throw new Error('Codex 本机执行环境不可用，请更新或重新启动本机 Codex');
      }
      const common = {
        config: { ...config, model_reasoning_effort: input.reasoningEffort || 'medium', ...(skillRelay ? {
          mcp_servers: { ...config.mcp_servers, oxlyc_creative_skills: { enabled: true, required: true,
            url: skillRelay.server.url, http_headers: Object.fromEntries(skillRelay.server.headers.map(header => [header.name, header.value])),
            enabled_tools: catalogUpgrade!.relayTools.map(tool => tool.name), startup_timeout_sec: 15,
            tool_timeout_sec: catalogUpgrade!.relayTools.some(tool => tool.name === DRAMA_ANALYSIS_TOOL) ? 120 : 30 } },
        } : {}) },
        ...(input.model ? { model: input.model } : {}), modelProvider: 'openai', cwd: store.workspace,
        runtimeWorkspaceRoots: [store.workspace], sandbox: draft ? 'read-only' : 'workspace-write', approvalPolicy: draft ? 'never' : 'on-request', approvalsReviewer: 'user',
        developerInstructions: canvasTurnInstructions(input.execution?.instructions ?? [
          'You are the native Codex agent working in the Oxlyc canvas. The supplied oxlyc tools operate only on the current canvas.',
          nativeCanvasTaskGuidance,
          ...(catalogUpgrade ? [`This resumed thread retains its original dynamic tool catalog. The oxlyc_creative_skills MCP server supplies only these current canvas tools: ${catalogUpgrade.relayTools.map(tool => tool.name).join(', ')}. Use those scoped MCP tools when needed; all other original tools remain available.`] : []),
          ...(catalogUpgrade?.relayTools.some(tool => tool.name === CREATIVE_SKILL_LOADER_TOOL)
            ? ['For built-in creative Skills, always use the current oxlyc_creative_skills MCP server tool whose name ends with oxlyc_load_canvas_skill. This resumed thread may also retain an older unprefixed dynamic tool with an outdated name enum; use the current MCP tool instead.'] : []),
          `UI selection at send time (node IDs; read current canvas before editing): ${JSON.stringify(input.selectedNodeIds || [])}`,
          'Use canvas tools for canvas changes and media generation. The canvas host applies the current task authorization and cost notices; do not bypass its tools with commands or other services.',
          'Use this isolated working directory for scripts and deliverables. Never edit project storage, chat mappings, or application files through shell commands.',
          'Manual Skill attachments apply only to the current turn; previous manual selections do not remain selected. Separately, use the built-in creative Skill loader when available and relevant under the discovery rules above.',
          `Current selected Skills: ${preparedSkills.map(skill => `${skill.name} (${skill.path})`).join(', ') || '(none)'}.`,
          'For each selected Skill, follow its SKILL.md and resolve relative references/scripts against that Skill directory. Do not claim a Skill was used unless its instructions were loaded.',
          ...(process.platform === 'win32' ? ['If PowerShell displays CJK reference text incorrectly, use Get-Content -LiteralPath <path> -Raw -Encoding UTF8 | ConvertTo-Json -EscapeHandling EscapeNonAscii. Avoid changing console encoding in restricted language mode.'] : []),
          'Keep generated files in the working directory and report their absolute paths. Preserve user supplied text when editing creative material.',
        ].join('\n'), input.hostContext),
      };
      let response: Record<string, unknown>;
      if (saved) {
        try { response = await connection.request('thread/resume', { ...common, threadId: saved.nativeThreadId, excludeTurns: true }); }
        catch (error) { throw new Error(`无法恢复原生会话，原记录已保留；请重试或新建对话。${safeCodexError(error).message}`, { cause: error }); }
      } else {
        response = await connection.request('thread/start', { ...common, allowProviderModelFallback: false,
          ephemeral: false, environments: draft ? [] : [{ environmentId: 'local', cwd: store.workspace, runtimeWorkspaceRoots: [store.workspace] }], selectedCapabilityRoots: [],
          dynamicTools: tools.map(tool => ({ type: 'function', name: tool.name, description: tool.description || tool.name, inputSchema: tool.inputSchema })),
        });
      }
      const id = (response.thread as { id?: string } | undefined)?.id;
      if (!id || saved && id !== saved.nativeThreadId) throw new Error('Codex 返回了不匹配的原生会话');
      // Fail before inference if this Codex version did not discover the required relay.
      if (skillRelay) await abortable(skillRelay.listed, controller.signal);
      if (controller.signal.aborted) throw new Error('已停止');
      // Codex does not persist an empty thread/start. Bind it only after the first turn is accepted.
      return { nativeThreadId: id, turnInput: [{ type: 'text', text: input.message, text_elements: [] }, ...skills],
        workspace: store.workspace, onStarted: () => { if (!saved) store.write(id, toolsHash); } };
    });
  } finally {
    controller.abort();
    skillRelay?.close();
    release();
    input.signal.removeEventListener('abort', cancelConnection);
    if (rpc) {
      rpc.close();
      await rpc.stopped;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 1000);
        void rpc!.exited.then(() => { clearTimeout(timer); resolve(); });
      });
    }
  }
}

function runSession(rpc: CodexRpc, mcp: CanvasMcpClient, tools: Array<{ name: string }>, input: NativeCanvasTurnInput,
  controller: AbortController, timeoutMs: number,
  prepare: () => Promise<{ nativeThreadId: string; turnInput: unknown[]; workspace: string; onStarted(): void }>): Promise<{ text: string; usage?: NativeCanvasUsage }> {
  return new Promise((resolve, reject) => {
    let settled = false, text = '', nativeThreadId = '', turnId = '', waiting = 0;
    const finalReplyOnly = needsFinalDramaReply(input);
    let writingItemId: string | undefined;
    let usage: NativeCanvasUsage | undefined;
    let persistStarted: (() => void) | undefined;
    let preparing = true;
    const setupDeadline = setTimeout(() => finish(new Error('连接本机 Codex 超时，请检查 Codex 是否能正常启动')), Math.min(timeoutMs, 60_000));
    const streamed = new Set<string>();
    const items = new Map<string, Record<string, unknown>>();
    const seenRequests = new Set<string>();
    let lastStatus = '';
    const status = (label: string) => { if (lastStatus !== label) { lastStatus = label; input.onEvent({ type: 'runtime-status', label }); } };
    let deadline = replyWaitNotice('Codex', status, timeoutMs);
    const progress = () => deadline.progress();
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; deadline.clear(); clearTimeout(setupDeadline); input.signal.removeEventListener('abort', abort);
      input.onSteerReady?.(null);
      if (error && nativeThreadId && turnId) void rpc.request('turn/interrupt', { threadId: nativeThreadId, turnId }).catch(() => undefined);
      controller.abort();
      rpc.close();
      if (error) reject(error);
      else {
        if (finalReplyOnly && text) input.onEvent({ type: 'content-delta', delta: text });
        resolve({ text, ...(usage ? { usage } : {}) });
      }
    };
    const abort = () => finish(new Error('已停止'));
    const exposeSteer = () => {
      if (settled || !nativeThreadId || !turnId) return;
      input.onSteerReady?.(async (messageId, message) => {
        if (settled || controller.signal.aborted) throw new Error('本轮已结束，消息仍保留在队列中');
        const expectedTurnId = turnId;
        const result = await rpc.request('turn/steer', { threadId: nativeThreadId, expectedTurnId, clientUserMessageId: messageId,
          input: [{ type: 'text', text: message, text_elements: [] }] });
        if (result.turnId !== expectedTurnId) throw new Error('Codex 未确认追加到当前轮次，请核对聊天记录后再重试');
        progress();
      });
    };
    const markStarted = () => {
      if (!persistStarted) return true;
      try {
        persistStarted(); persistStarted = undefined;
        for (const skill of input.skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
        return true;
      }
      catch (error) { finish(safeCodexError(error)); return false; }
    };
    input.signal.addEventListener('abort', abort, { once: true });
    rpc.onError = error => finish(error);
    const emitText = (delta: string) => {
      if (!delta) return;
      if (!finalReplyOnly) { text += delta; input.onEvent({ type: 'content-delta', delta }); }
      progress();
    };
    const serve = async (frame: CodexRpcFrame) => {
      const p = frame.params || {}, id = frame.id!;
      if (!nativeThreadId || p.threadId !== nativeThreadId || turnId && p.turnId !== turnId) {
        rpc.respondError(id, 'Request does not belong to the active canvas turn');
        finish(new Error('Codex 请求不属于当前画布会话')); return;
      }
      const requestKey = `${typeof id}:${String(id)}`;
      if (seenRequests.has(requestKey)) { finish(new Error('Codex 返回重复请求，已停止以避免重复操作')); return; }
      seenRequests.add(requestKey);
      waiting++; deadline.clear();
      try {
        if (frame.method === 'item/tool/call') {
          if (p.namespace || !tools.some(tool => tool.name === p.tool)) throw new Error('Codex 请求了未授权的画布工具');
          if (finalReplyOnly) text = '';
          status(`正在操作画布：${String(p.tool)}`);
          let result: CanvasMcpResult;
          try { result = await mcp.callTool(String(p.tool), p.arguments ?? {}); }
          catch (error) { result = { isError: true, content: [{ type: 'text', text: safeCodexError(error).message }] }; }
          if (!settled) rpc.respond(id, toolResponse(result));
        } else if (frame.method === 'item/permissions/requestApproval') {
          const requested = p.permissions && typeof p.permissions === 'object' && !Array.isArray(p.permissions)
            ? p.permissions as Record<string, unknown> : {};
          const grants = Object.fromEntries(['network', 'fileSystem'].filter(key => requested[key] && typeof requested[key] === 'object')
            .map(key => [key, requested[key]]));
          status('正在核对本轮操作授权');
          const approved = Object.keys(grants).length > 0 && await input.onApproval({ id: `${nativeThreadId}:${String(id)}`,
            kind: grants.fileSystem ? 'file' : 'command',
            description: ['Codex 请求本轮额外权限（仅本轮有效）', p.reason, p.cwd, JSON.stringify(grants, null, 2)].filter(Boolean).join('\n') });
          if (!settled) rpc.respond(id, { permissions: approved ? grants : {}, scope: 'turn' });
        } else if (frame.method === 'item/tool/requestUserInput') {
          const questions = Array.isArray(p.questions) ? p.questions.flatMap(question => question && typeof question.question === 'string' ? [question.question] : []) : [];
          if (questions.length) emitText(`\n${questions.join('\n')}\n`);
          status('请在聊天中回复补充信息');
          // No answer has been supplied. An empty answer map lets Codex return to ordinary conversation.
          rpc.respond(id, { answers: {} });
        } else if (frame.method === 'item/commandExecution/requestApproval' || frame.method === 'item/fileChange/requestApproval') {
          const kind = frame.method.includes('commandExecution') ? 'command' : 'file';
          const item = items.get(String(p.itemId));
          const description = [p.reason, p.command || item?.command, p.cwd, p.grantRoot,
            kind === 'file' && item?.changes ? JSON.stringify(item.changes) : '',
            p.additionalPermissions ? JSON.stringify(p.additionalPermissions) : '',
            p.networkApprovalContext ? JSON.stringify(p.networkApprovalContext) : ''].filter(Boolean).join('\n');
          status('正在核对本轮操作授权');
          const approved = await input.onApproval({ id: `${nativeThreadId}:${String(id)}`, kind,
            description: description || (kind === 'command' ? 'Codex 请求运行本机命令' : 'Codex 请求修改文件') });
          if (!settled) rpc.respond(id, { decision: approved ? 'accept' : 'decline' });
        } else throw new Error(`此原生操作暂不支持：${frame.method}`);
      } catch (error) { if (!settled) { rpc.respondError(id, safeCodexError(error).message); finish(safeCodexError(error)); } }
      finally {
        waiting--;
        if (!settled && waiting === 0) { deadline = replyWaitNotice('Codex', status, timeoutMs); status('Codex 正在继续处理'); }
      }
    };
    rpc.onFrame = frame => {
      if (settled) return;
      const p = frame.params || {};
      if (frame.method && frame.id !== undefined) { void serve(frame); return; }
      // Startup warnings and connection failures can arrive before thread/start resolves.
      // This RPC process owns one chat; accept unscoped diagnostics, never another thread's.
      if (p.threadId != null && p.threadId !== nativeThreadId) return;
      if (p.turnId !== undefined && turnId && p.turnId !== turnId) return;
      if (frame.method === 'error') {
        const error = safeCodexError((p.error as { message?: string } | undefined)?.message);
        if (p.willRetry === true) status(`连接中断，Codex 正在重试：${error.message}`);
        else finish(error);
        return;
      }
      if (frame.method === 'warning' || frame.method === 'configWarning') {
        status(`Codex 提示：${safeCodexError(p.message || p.summary || '请检查本机配置').message}`); return;
      }
      if (frame.method === 'mcpServer/startupStatus/updated' && preparing) { status('正在准备画布工具连接'); return; }
      if (frame.method === 'windowsSandbox/setupCompleted') {
        if (p.success === false) finish(new Error('Codex 本机运行环境准备失败，请在 Codex 中完成 Windows 沙箱设置'));
        return;
      }
      if (p.threadId !== nativeThreadId) return;
      const turn = p.turn as { id?: string; status?: string; error?: { message?: string } } | undefined;
      if (frame.method === 'turn/started' && turn?.id) { turnId = turn.id; exposeSteer(); if (markStarted()) progress(); return; }
      if (p.turnId !== undefined && turnId && p.turnId !== turnId) return;
      if (frame.method === 'item/agentMessage/delta') {
        if (finalReplyOnly && typeof p.delta === 'string') {
          const id = String(p.itemId);
          if (writingItemId !== id) text = '';
          writingItemId = id;
          if (items.get(id)?.phase !== 'commentary') text += p.delta;
        }
        streamed.add(String(p.itemId)); if (typeof p.delta === 'string') emitText(p.delta);
      } else if (frame.method === 'item/started' || frame.method === 'item/completed') {
        const item = p.item as Record<string, unknown> | undefined;
        if (finalReplyOnly && item?.type === 'agentMessage') {
          const id = String(item.id), phase = item.phase ?? items.get(id)?.phase;
          if (id !== writingItemId || phase === 'commentary') text = '';
          writingItemId = id;
          // A completed item is a snapshot of this message, even if some deltas were already delivered.
          if (frame.method === 'item/completed' && phase !== 'commentary' && typeof item.text === 'string') text = item.text;
        } else if (finalReplyOnly && frame.method === 'item/started' &&
          (item?.type === 'commandExecution' || item?.type === 'mcpToolCall' || item?.type === 'dynamicToolCall')) text = '';
        if (item?.id) items.set(String(item.id), item);
        if (item?.type === 'agentMessage' && frame.method === 'item/completed' && !streamed.has(String(item.id)) && typeof item.text === 'string') {
          streamed.add(String(item.id)); emitText(item.text);
        } else if (item?.type === 'commandExecution') status('Codex 正在运行命令');
        else if (item?.type === 'fileChange') status('Codex 正在处理文件');
        else if (item?.type === 'reasoning') status('Codex 正在思考');
        progress();
      } else if (frame.method === 'thread/tokenUsage/updated') {
        const value = (p.tokenUsage as { last?: { inputTokens: number; outputTokens: number; totalTokens: number; cachedInputTokens?: number } } | undefined)?.last;
        if (value && [value.inputTokens, value.outputTokens, value.totalTokens].every(n => Number.isFinite(n) && n >= 0)) {
          usage = { promptTokens: value.inputTokens, completionTokens: value.outputTokens, totalTokens: value.totalTokens,
            ...(typeof value.cachedInputTokens === 'number' && value.cachedInputTokens >= 0 ? { cachedPromptTokens: value.cachedInputTokens } : {}) };
        }
      } else if (frame.method === 'turn/completed') {
        if (turnId && turn?.id !== turnId) return;
        if (!markStarted()) return;
        finish(turn?.status === 'completed' ? undefined : new Error(turn?.status === 'interrupted' ? '已停止' : safeCodexError(turn?.error?.message || '原生任务未完成').message));
      } else if (/^item\/(?:reasoning|commandExecution)\//.test(frame.method || '') && typeof p.delta === 'string' && p.delta) {
        if (frame.method?.startsWith('item/reasoning/')) status('Codex 正在思考');
        progress();
      }
    };
    if (input.signal.aborted) { abort(); return; }
    void (async () => {
      const prepared = await prepare();
      if (settled) return;
      preparing = false; clearTimeout(setupDeadline); progress();
      nativeThreadId = prepared.nativeThreadId;
      persistStarted = prepared.onStarted;
      status('已连接本机 Codex，正在等待模型响应');
      const response = await rpc.request('turn/start', { threadId: nativeThreadId, input: prepared.turnInput,
        cwd: prepared.workspace, runtimeWorkspaceRoots: [prepared.workspace],
        ...(input.scope === 'drama' ? { environments: [], approvalPolicy: 'never' } : {
          environments: [{ environmentId: 'local', cwd: prepared.workspace, runtimeWorkspaceRoots: [prepared.workspace] }],
          approvalPolicy: 'on-request', approvalsReviewer: 'user',
          sandboxPolicy: { type: 'workspaceWrite', writableRoots: [prepared.workspace], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true },
        }),
        effort: input.reasoningEffort || 'medium',
        ...(input.model ? { model: input.model } : {}) });
      if (!settled) {
        if (!turnId) turnId = String((response.turn as { id?: string } | undefined)?.id || '');
        exposeSteer();
        markStarted();
      }
    })().catch(error => finish(safeCodexError(error)));
  });
}
