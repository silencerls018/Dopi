import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { openQoderSession } from '../qoderAgent/sdkSession';
import type { Options, SDKUserMessage } from '@qoder-ai/qoder-agent-sdk';
import { selectQoderModel } from '../qoderAgent/reasoning';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import type { NativeCanvasResult, NativeCanvasSteer } from '../../shared/nativeCanvas';
import { buildQoderSdkOptions, parseQoderMessage, type QoderQueryFactory } from '../qoderAgent/workerLaunch';
import { discoverConfiguredQoderEntry, type resolveConfiguredQoderEntry } from '../qoderAgent/service';
import { replyWaitNotice } from './replyWaitNotice';
import { createCanvasMcpClient } from './mcpClient';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace';
import { needsFinalDramaReply } from '../../shared/dramaSkill';
import { nativeCanvasSessionStore } from './sessionStore';
import { stopNativeCanvasProcess } from './processStop';
import { assertNativeReasoning } from './reasoning';
import { qoderCanvasModel } from './qoderModelInventory';
import { assertCanvasContextWindow } from '../../shared/canvasContextWindow';
import { providerCanvasTools } from './providerCanvasTools';
import { restrictNativeTools } from './canvasToolPolicy';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasToolsHash } from './toolCatalogCompatibility';

type Dependencies = { resolveEntry?: typeof resolveConfiguredQoderEntry; createQuery?: QoderQueryFactory;
  createMcpClient?: typeof createCanvasMcpClient; beginTurn?: typeof beginCanvasAssistantTurn; timeoutMs?: number;
  spawn?: typeof spawn; stopProcess?: typeof stopNativeCanvasProcess; steerTimeoutMs?: number };
const BUILTINS = ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep'];
function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('已停止'));
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
  });
}
async function waitForShutdown(operations: Promise<unknown>[]): Promise<void> {
  if (!operations.length) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([Promise.all(operations), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('等待 Qoder 原生任务退出超时，请检查本机 Qoder 任务')), 8_000);
    })]);
  } finally { clearTimeout(timer); }
}

/** Independent native SDK session: Qoder owns history and the complete real-tool loop. */
export async function runQoderCanvasTurn(input: NativeCanvasTurnInput, deps: Dependencies = {}): Promise<NativeCanvasResult> {
  input.signal.throwIfAborted();
  if (!input.message.trim()) throw new Error('请输入消息');
  const entry = deps.resolveEntry ? deps.resolveEntry() : await discoverConfiguredQoderEntry();
  input.signal.throwIfAborted();
  if (!entry) throw new Error('未找到本机 Qoder，请先安装并登录');
  const controller = new AbortController();
  const releaseLease = input.execution?.beginTurn() || (deps.beginTurn || beginCanvasAssistantTurn)(input,
    activity => input.onEvent({ type: 'canvas-activity', activity }));
  let released = false;
  const release = () => { if (!released) { released = true; releaseLease(); } };
  const children: ChildProcessWithoutNullStreams[] = [], stops: Promise<void>[] = [], closed: Promise<void>[] = [];
  let stopFailure: unknown;
  const stopChildren = () => { release(); for (const child of children.splice(0)) stops.push((deps.stopProcess || stopNativeCanvasProcess)(child)
    .catch(error => { stopFailure ??= error; })); };
  const waitChildren = async () => { await Promise.all(stops); if (stopFailure) throw stopFailure; await waitForShutdown(closed); };
  controller.signal.addEventListener('abort', stopChildren, { once: true });
  const abort = () => controller.abort(new Error('已停止'));
  input.signal.addEventListener('abort', abort, { once: true });
  let opened: Awaited<ReturnType<typeof openQoderSession>> | undefined, relay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined;
  let deadline: ReturnType<typeof replyWaitNotice> | undefined;
  const steerReceipts = new Map<string, (consumed: boolean) => void>();
  let waiting = 0, active = false, text = '', streamed = false;
  const status = (label: string) => { if (!controller.signal.aborted) input.onEvent({ type: 'runtime-status', label }); };
  const restartDeadline = () => {
    deadline?.clear();
    if (active && !waiting && !controller.signal.aborted) deadline = replyWaitNotice('Qoder', status, deps.timeoutMs);
  };
  const wait = (start: boolean) => { waiting = Math.max(0, waiting + (start ? 1 : -1)); restartDeadline(); };
  const setupTimer = setTimeout(() => controller.abort(new Error('Qoder 原生连接准备超时，请重试')), 45_000);
  try {
    const store = nativeCanvasSessionStore({ ...input, agent: 'qoder' });
    const skills = prepareNativeCanvasSkills(nativePromptSkills(input), store.workspace), saved = store.read();
    let promptAccepted = false, steer: NativeCanvasSteer | undefined;
    const markPromptAccepted = () => {
      if (promptAccepted) return;
      promptAccepted = true;
      if (steer && !completed) input.onSteerReady?.(steer);
      input.onPromptSubmitted?.();
      if (!pagedSkill) for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id });
    };
    status(saved ? '正在恢复 Qoder 对话' : '正在连接本机 Qoder');
    const hostTools = providerCanvasTools(input, () => (deps.createMcpClient || createCanvasMcpClient)(input, controller.signal));
    const mcp = hostTools.client;
    // The persisted fingerprint describes the session's stable directory. Plain writing
    // can omit its relay for one turn without invalidating the next canvas request.
    const catalog = await abortable(mcp.listTools(), controller.signal);
    const toolsHash = nativeCanvasToolsHash(catalog);
    if (saved && saved.toolsHash !== toolsHash && !await abortable(hostTools.acceptsLegacyHash(saved.toolsHash, 'canonical'), controller.signal))
      throw new Error('画布工具已更新，请新建 Qoder 对话；原记录已保留');
    const tools = hostTools.plainChat ? [] : catalog;
    if (!hostTools.plainChat) relay = await createWorkBuddyMcpRelay(mcp, tools, controller.signal, (name, running) => {
      wait(running); if (running) status(`Qoder 正在使用画布工具：${name}`);
    });
    controller.signal.throwIfAborted();
    const allowed = tools.map(tool => `mcp__oxlyc_canvas__${tool.name}`);
    const restricted = restrictNativeTools(input);
    const builtins = restricted ? [] : BUILTINS;
    const pagedSkill = restricted && await hostTools.pagedSkillInstruction(skills);
    const skillHints = pagedSkill ? [pagedSkill] : skills.map(skill => restricted ? skill.content
      : `Read and apply the user-selected Skill at ${JSON.stringify(skill.path)} for this request. Resolve relative resources from its directory.`);
    const nativeId = saved?.nativeThreadId || randomUUID();
    const initialMessageId = randomUUID();
    let submit!: () => void;
    const ready = new Promise<void>(resolve => { submit = resolve; });
    const prompt = (async function* (): AsyncGenerator<SDKUserMessage> {
      await abortable(ready, controller.signal); controller.signal.throwIfAborted();
      yield { type: 'user', parent_tool_use_id: null, session_id: nativeId, uuid: initialMessageId, client_composed: true,
        message: { role: 'user', content: [{ type: 'text', text: input.message }] } };
    })();
    const options: Options = {
      ...buildQoderSdkOptions(entry, { prompt: '', model: input.model, reasoningEffort: input.reasoningEffort }, controller),
      cwd: store.workspace, persistSession: true, ...(saved ? { resume: nativeId } : { sessionId: nativeId }),
      tools: builtins, skills: [], plugins: [], settingSources: [], memory: {}, evolution: {},
      settings: { mcp: { lazyLoad: false }, disableAllHooks: true, enabledPlugins: {},
        permissions: { ...(restricted ? {} : { ask: ['Bash', 'Write', 'Edit'] }), defaultMode: 'default' } },
      strictMcpConfig: true, allowedMcpServerNames: relay ? ['oxlyc_canvas'] : [], allowedTools: allowed,
      mcpServers: relay ? { oxlyc_canvas: { type: 'http', url: relay.server.url,
        headers: Object.fromEntries(relay.server.headers.map(header => [header.name, header.value])),
        tools: tools.map(tool => ({ name: tool.name, alwaysLoad: true, permission_policy: 'always_allow' })) } } : {},
      systemPrompt: [input.execution?.instructions ?? hostTools.previewInstructions ?? (restricted ? hostTools.instructions : [
        'You are the native Qoder agent working in the current Dopi project.', hostTools.instructions,
        'Use canvas tools for canvas changes and media generation. The canvas host applies the current task authorization and cost notices; never bypass its tools with commands or external services.',
        'Use the isolated current working directory for scripts and deliverables. Never write project storage, application files, or chat mappings through shell commands.',
        'Manual Skill attachments apply only to the current message and take priority over built-in creative Skills for overlapping work. Resolve their references/scripts from their supplied directories. Native command permissions are handled by the host task policy.',
        'Keep output files in this workspace and report their absolute paths. Do not claim a Skill was used unless its supplied instructions were loaded.',
      ].join('\n')), input.hostContext,
      !input.execution && !hostTools.previewInstructions && hostTools.selection,
      !input.execution && `Current selected Skills: ${JSON.stringify(skills.map(skill => skill.name))}. Earlier manual selections are not active.`,
      ...(!input.execution ? skillHints : []),
      ].filter(Boolean).join('\n\n'),
      canUseTool: async (name, args, request) => {
        controller.signal.throwIfAborted();
        if (allowed.includes(name)) return { behavior: 'allow', updatedInput: args };
        if (!builtins.includes(name)) return { behavior: 'deny', message: restricted
          ? '请仅使用本轮列出的宿主工具，按已有资料继续处理可完成的部分。' : 'This native canvas session does not expose that tool.' };
        wait(true);
        try {
          status('正在核对本轮 Qoder 操作授权');
          const approved = await abortable(input.onApproval({ id: request.toolUseID || randomUUID(),
            kind: name === 'Write' || name === 'Edit' ? 'file' : 'command',
            description: `${request.title || name}\n工作目录：${store.workspace}\n${JSON.stringify(args).slice(0, 12000)}` }), controller.signal);
          return approved ? { behavior: 'allow', updatedInput: args, permissionScope: 'once' }
            : { behavior: 'deny', message: '用户拒绝了这次操作，请继续处理可完成的部分。' };
        } finally { wait(false); }
      },
      resolveModel: context => {
        controller.signal.throwIfAborted();
        if (context.purpose === 'main' && context.sessionId !== nativeId) {
          throw new Error('Qoder 请求了不同会话的模型，已停止以保护聊天归属。');
        }
        const model = selectQoderModel(context.availableModels, input.model);
        const metadata = qoderCanvasModel(model);
        if (input.reasoningEffort) assertNativeReasoning(metadata, input.reasoningEffort);
        assertCanvasContextWindow(metadata, input.contextWindow);
        const contextWindow = input.contextWindow ?? metadata.contextWindow?.defaultTokens;
        return { model: model.value, ...(input.reasoningEffort || contextWindow !== undefined ? { parameters: {
          ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}), ...(contextWindow !== undefined ? { contextWindow } : {}),
        } } : {}) };
      },
      onElicitation: async () => { status('Qoder 需要补充信息，请在聊天中说明'); return { action: 'decline' }; },
      spawnQoderCLIProcess: request => {
        const child = (deps.spawn || spawn)(entry.runtimeScript ? entry.hostExe : request.command, request.args,
          { cwd: request.cwd, env: request.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }) as ChildProcessWithoutNullStreams;
        children.push(child); child.stderr.resume();
        closed.push(new Promise(resolve => child.once('close', () => resolve())));
        if (controller.signal.aborted) stopChildren();
        return child;
      },
    };
    opened = await openQoderSession(entry, { prompt, options }, deps.createQuery);
    const { session } = opened;
    const initialized = await abortable(session.initializationResult(), controller.signal);
    const metadata = qoderCanvasModel(selectQoderModel(initialized.models, input.model));
    if (input.reasoningEffort) assertNativeReasoning(metadata, input.reasoningEffort);
    assertCanvasContextWindow(metadata, input.contextWindow);
    if (relay && tools.length) await abortable(relay.listed, controller.signal);
    controller.signal.throwIfAborted();
    active = true; clearTimeout(setupTimer); restartDeadline(); status('Qoder 正在准备回复'); submit();
    let completed = false, usage: NativeCanvasResult['usage'];
    const finalReplyOnly = needsFinalDramaReply(input);
    // Drive the iterator explicitly: our lease/process-tree shutdown must run
    // before SDK return()/close() can terminate only the CLI parent process.
    for (;;) {
      const next = await abortable(session.next(), controller.signal);
      if (next.done) break;
      const frame = next.value;
      controller.signal.throwIfAborted();
      if ('parent_tool_use_id' in frame && frame.parent_tool_use_id) continue;
      if (frame.type === 'system' && frame.subtype === 'init') {
        if (frame.session_id !== nativeId) throw new Error('Qoder 恢复了不同的原生会话，已停止以保护聊天归属');
        store.write(nativeId, toolsHash);
        // The SDK uses this CLI capability to track UUID-stamped async commands.
        const running = session;
        const capabilities = frame.capabilities ?? initialized.capabilities;
        if (input.onSteerReady && typeof running.streamInput === 'function'
          && Array.isArray(capabilities) && capabilities.includes('msg_lifecycle_v1')) {
          steer = async (messageId, text) => {
            if (!active || controller.signal.aborted) throw new Error('Qoder 本轮已结束');
            if (steerReceipts.has(messageId)) throw new Error('这条补充正在等待 Qoder 确认');
            let timer: NodeJS.Timeout | undefined;
            try {
              const delivered = await new Promise<boolean>((resolve, reject) => {
                steerReceipts.set(messageId, resolve);
                timer = setTimeout(() => resolve(false), deps.steerTimeoutMs ?? 30_000);
                // A matching lifecycle receipt, write failure or turn teardown settles the
                // queue item. The SDK's write promise can still be pending after shutdown.
                void running.streamInput((async function* (): AsyncGenerator<SDKUserMessage> {
                  if (!active || controller.signal.aborted || !steerReceipts.has(messageId)) return;
                  // Both SDK generations reserve "now" for interrupting the active turn.
                  yield { type: 'user', session_id: nativeId, uuid: messageId, parent_tool_use_id: null,
                    priority: 'next', shouldQuery: false, client_composed: true, message: { role: 'user', content: text } };
                })()).catch(reject);
              });
              if (!delivered) throw new Error('Qoder 尚未确认本轮接收了这条补充，请核对本轮回复');
            } finally { clearTimeout(timer); steerReceipts.delete(messageId); }
          };
          if (promptAccepted) input.onSteerReady(steer);
        }
      } else if (frame.type === 'result' && frame.session_id !== nativeId) {
        throw new Error('Qoder 返回了不匹配的会话结果');
      } else if ('session_id' in frame && frame.session_id !== undefined && frame.session_id !== nativeId) {
        // Discard unrelated updates before parsing their text or accepting a queued message.
        continue;
      } else if (frame.type === 'command_lifecycle' && frame.session_id === nativeId && frame.state !== 'queued') {
        const consumed = frame.state === 'started' || frame.state === 'completed';
        if (consumed && frame.command_uuid === initialMessageId) markPromptAccepted();
        steerReceipts.get(frame.command_uuid)?.(consumed);
      }
      const parsed = parseQoderMessage(frame as unknown as Record<string, unknown>);
      if (parsed?.type === 'error') throw new Error(parsed.message);
      if (parsed?.type === 'turn_start') streamed = false;
      else if (parsed?.type === 'text' || parsed?.type === 'fallback_text') {
        if (parsed.type === 'text' || !streamed) {
          text += parsed.text;
          if (!finalReplyOnly) input.onEvent({ type: 'content-delta', delta: parsed.text });
        }
        streamed = true; markPromptAccepted(); deadline?.progress();
      } else if (parsed?.type === 'activity') {
        const phase = parsed.activity.phase;
        status(phase === 'queued' ? 'Qoder 模型正在排队' : phase === 'retrying' ? 'Qoder 正在重试连接'
          : phase === 'compacting' ? 'Qoder 正在整理对话上下文' : 'Qoder 正在等待模型回复');
        // Queue polling and transport retries are not model/tool progress.
      } else if (parsed?.type === 'reasoning' || parsed?.type === 'progress') {
        markPromptAccepted(); deadline?.progress(); status(parsed.type === 'progress' && parsed.activity === 'tool' ? 'Qoder 正在调用工具' : 'Qoder 正在思考');
      }
      if (text.length > 8 * 1024 * 1024) throw new Error('Qoder 回复过大');
      if (frame.type === 'result') {
        if (frame.subtype !== 'success' || frame.is_error) throw new Error('Qoder 未完成本轮，请检查连接后重试');
        // The verified success frame carries the final answer. Earlier messages can announce a Skill read.
        const finalText = frame.result || '';
        if (finalText.length > 8 * 1024 * 1024) throw new Error('Qoder 回复过大');
        if (finalReplyOnly || finalText.trim()) {
          // A non-prefix answer supersedes the streamed draft in the terminal result.
          // Streaming it again would append a second answer before the UI settles.
          const delta = finalReplyOnly ? finalText : finalText.startsWith(text) ? finalText.slice(text.length) : '';
          if (delta) input.onEvent({ type: 'content-delta', delta });
          text = finalText;
        }
        store.write(nativeId, toolsHash);
        if (frame.usage) usage = { promptTokens: frame.usage.input_tokens || 0, completionTokens: frame.usage.output_tokens || 0,
          totalTokens: (frame.usage.input_tokens || 0) + (frame.usage.output_tokens || 0), cachedPromptTokens: frame.usage.cache_read_input_tokens || 0 };
        completed = true; markPromptAccepted(); break;
      }
    }
    controller.signal.throwIfAborted();
    if (!completed) throw new Error('Qoder 原生消息流结束，但未收到完成结果');
    return { text, ...(usage ? { usage } : {}) };
  } finally {
    active = false;
    input.onSteerReady?.(null);
    for (const settle of steerReceipts.values()) settle(false);
    steerReceipts.clear();
    clearTimeout(setupTimer); deadline?.clear(); release(); controller.abort(); relay?.close();
    input.signal.removeEventListener('abort', abort);
    try { await waitForShutdown(opened ? [opened.close()] : []); }
    finally { await waitChildren(); }
  }
}
