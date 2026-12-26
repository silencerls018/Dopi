import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { launchNativeMedia, mediaTools, type MediaLaunchInput } from './launch';
import { withNativeAccountTask } from '../nativeCanvas/usage';
import { antigravityImageEvidence } from './antigravityReceipts';
import { decodeAntigravityToolInput } from './antigravityToolInput';
import { nativeParameterMismatch, unwrapNativeToolInput, type NativeParameterValues } from './parameters';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Json = Record<string, unknown>;
const object = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
export function safeMediaError(value: unknown): string {
  return String(value instanceof Error ? value.message : value || '原生生成未返回结果')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(/((?:access_token|refresh_token|api_key|token|apiKey)\s*["']?\s*[:=]\s*["']?)[^\s,"'}]+/gi, '$1[redacted]').slice(-1600);
}
export type MediaWorkerResult = { sessionId: string; toolOutput: string; toolNames: string[]; text: string };
export function nativeToolFailure(name: string, output: unknown): string {
  if (!['ImageGen', 'ImageEdit', 'VideoGen', 'VideoGenRetrieve', 'generate_image'].includes(name)) return '';
  const texts: string[] = [];
  const visit = (value: unknown, depth = 0) => {
    if (depth > 8) return;
    if (typeof value === 'string') texts.push(value);
    else if (Array.isArray(value)) value.forEach(item => visit(item, depth + 1));
    else if (object(value)) { if (value.isError || value.is_error || value.error) texts.push('Error: ' + JSON.stringify(value)); else Object.values(value).forEach(item => visit(item, depth + 1)); }
  };
  visit(output);
  return texts.find(text => /^(?:Video generation failed|Image generation failed|Error:|图片生成失败|视频生成失败)/im.test(text)) || '';
}
type MediaWorkerInput = MediaLaunchInput & { prompt: string; signal: AbortSignal;
  outputReady?: () => boolean;
  onTrace?: (frame: Json) => void;
  onProgress?: (event: { sessionId?: string; toolOutput?: string; toolName?: string; parameterReceipt?: NativeParameterValues }) => void };
type MediaLaunch = (input: MediaLaunchInput) => ChildProcessWithoutNullStreams | Promise<ChildProcessWithoutNullStreams>;

export function runNativeMedia(input: MediaWorkerInput, launch: MediaLaunch = launchNativeMedia): Promise<MediaWorkerResult> {
  const agent = input.provider === 'antigravity' ? 'gemini' : input.provider;
  return withNativeAccountTask(agent, () => runMediaSession(input, launch));
}

/** Separate media session. Permission requests authorize only the requested native media tools. */
async function runMediaSession(input: MediaWorkerInput, launch: MediaLaunch): Promise<MediaWorkerResult> {
  const child = await launch(input), allowed = new Set(mediaTools(input));
  const pending = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void }>();
  const calls = new Map<string, string>();
  const callInputs = new Map<string, Record<string, unknown>>();
  let parametersVerified = !Object.keys(input.parameters || {}).length;
  let finishImage: () => void = () => undefined;
  const imageComplete = new Promise<void>(resolve => { finishImage = resolve; });
  const imageChildren = new Map<string, { conversation_id: string; log_uri?: string }>();
  const imageDispatches = new Set<string>(), incompleteImageDispatches = new Set<string>();
  const submissions = new Set<string>();
  const submission = (id: string) => {
    submissions.add(id);
    if (submissions.size > 1) { fail('已提交一次原生生成，已停止额外提交，避免重复扣费。'); return false; }
    return true;
  };
  const result: MediaWorkerResult = { sessionId: '', toolOutput: '', toolNames: [], text: '' };
  let sequence = 0, buffer = '', stderr = '', ended = false, failure: Error | undefined;
  let failAgy: (error: Error) => void = () => undefined, finishAgy: () => void = () => undefined;
  const send = (value: unknown) => { if (!ended) child.stdin.write(JSON.stringify(value) + '\n'); };
  const fail = (value: unknown) => {
    const error = new Error(safeMediaError(value));
    failure = error;
    for (const request of pending.values()) request.reject(error); pending.clear(); failAgy(error);
    if (!ended) { ended = true; child.kill(); }
  };
  const request = (method: string, params: unknown) => new Promise<Json>((resolve, reject) => {
    if (ended) { reject(new Error('原生媒体会话已关闭')); return; }
    const id = ++sequence; pending.set(id, { resolve, reject }); send({ jsonrpc: '2.0', id, method, params });
  });
  const observe = (name: string, output: unknown) => {
    const error = nativeToolFailure(name, output); if (error) { fail(error); return; }
    if (!result.toolNames.includes(name)) result.toolNames.push(name);
    const text = typeof output === 'string' ? output : JSON.stringify(output);
    result.toolOutput = (result.toolOutput + '\n' + text).slice(-2 * 1024 * 1024);
    input.onProgress?.({ toolName: name, toolOutput: text });
    if (input.kind === 'image' && input.provider !== 'antigravity' && parametersVerified
      && ['ImageGen', 'ImageEdit'].includes(name) && input.outputReady?.()) finishImage();
  };
  const toolName = (value: Json, complete = false): string => {
    const meta = object(value._meta) ? value._meta : {};
    const name = String(meta['codebuddy.ai/toolName'] || meta['qoder.ai/toolName'] || value.name || value.title || '').split(/[ (:：]/)[0];
    const args = object(value.rawInput) ? value.rawInput : {};
    return name === 'DeferExecuteTool' ? (complete || meta['codebuddy.ai/toolArgumentsComplete'] === true ? String(args.toolName || '') : '') : name;
  };
  const verifyParameters = (rawInput: unknown, completed = false): boolean => {
    const error = nativeParameterMismatch(input.parameters, rawInput);
    if (error) { fail(error); return false; }
    if (completed) { parametersVerified = true; input.onProgress?.({ parameterReceipt: { ...input.parameters } }); }
    return true;
  };
  const consume = (line: string) => {
    let frame: Json; try { frame = JSON.parse(line); } catch { return; }
    if (!object(frame)) return;
    input.onTrace?.(frame);
    if (input.provider === 'antigravity') {
      const step = frame.step_update;
      if (object(step)) {
        if (typeof step.conversation_id === 'string') { result.sessionId = step.conversation_id; input.onProgress?.({ sessionId: result.sessionId }); }
        // New agy versions also emit invoke_subagent tool steps for the same
        // dispatch. Validate its target and count the step only once across both forms.
        if (step.step_type === 'subagent' || (step.step_type === 'tool' && step.tool_name === 'invoke_subagent')) {
          const decodedInfo = decodeAntigravityToolInput(step.subagent_info);
          const info = object(decodedInfo) ? decodedInfo : {};
          const children = Array.isArray(info.subagents) ? info.subagents : [];
          const tool = object(step.tool_info) ? step.tool_info : {};
          const args = unwrapNativeToolInput(decodeAntigravityToolInput(tool.parameters));
          const targets = 'Subagents' in args ? args.Subagents : 'TypeName' in args ? [args] : undefined;
          if (('TypeName' in args && args.TypeName !== 'image-generator')
            || (targets !== undefined && (!Array.isArray(targets) || targets.length !== 1
            || targets.some(target => !object(target) || target.TypeName !== 'image-generator')))
            || ('subagents' in info && (!Array.isArray(info.subagents) || children.length > 1
              || children.some(child => !object(child) || child.type_name !== 'image-generator' || typeof child.conversation_id !== 'string')))) {
            const targetTypes = targets === undefined ? [] : Array.isArray(targets) ? targets.map(target => object(target) ? target.TypeName : typeof target) : [typeof targets];
            fail(`原生生图调度校验失败：当前调用目标 ${JSON.stringify(targetTypes).slice(0, 160)}，返回子任务 ${children.length} 个。仅允许一个 image-generator；此检查仅针对本次任务，与其他智能体是否启用无关。`); return;
          }
          if (!Number.isInteger(step.step_index) || Number(step.step_index) < 0) { fail('原生生图调度缺少步骤标识'); return; }
          const id = `agy-${String(step.step_index)}`;
          if (!targets && !children.length && !imageDispatches.has(id)) {
            if (step.state === 'ACTIVE') { incompleteImageDispatches.add(id); return; }
            fail('无法确认原生生图调度的 image-generator 目标'); return;
          }
          imageDispatches.add(id); incompleteImageDispatches.delete(id);
          if (!submission(id)) return;
          if (tool.error) { fail(JSON.stringify(tool.error)); return; }
          if (step.state === 'DONE') {
            const added = children.filter(child => !imageChildren.has(child.conversation_id));
            for (const child of added) imageChildren.set(child.conversation_id, child);
            if (imageChildren.size > 1) { fail(`同一次媒体任务返回了 ${imageChildren.size} 个不同的原生生图子任务，已停止以避免重复生成；与其他智能体是否启用无关。`); return; }
            if (added.length) observe('image-generator', { nativeImageChildren: added });
          }
        } else if (step.step_type === 'tool') {
          const name = String(step.tool_name || '');
          if (['finish', 'view_file', 'view_image', 'list_dir'].includes(name)) return;
          if (!['generate_image', 'image_generation', 'imagegen', 'image_generator'].includes(name)) { fail(`原生媒体任务请求了未授权工具：${name}`); return; }
          if (!submission(`agy-${String(step.step_index)}`)) return;
          if (step.state === 'DONE') observe(name, step.tool_info);
        }
        if (typeof step.text_delta === 'string') result.text = (result.text + step.text_delta).slice(-128000);
      }
      if (object(frame.result)) {
        if (String(frame.result.status).toUpperCase() !== 'SUCCESS') fail(frame.result.error || 'Antigravity 生图失败');
        else {
          if (incompleteImageDispatches.size) { fail('无法确认原生生图调度的 image-generator 目标'); return; }
          const parent = /^[a-f0-9-]{36}$/i.test(result.sessionId) ? [{ conversation_id: result.sessionId,
            log_uri: pathToFileURL(path.join(os.homedir(), '.gemini/antigravity-cli/brain', result.sessionId, '.system_generated/logs/transcript.jsonl')).href }] : [];
          const evidence = antigravityImageEvidence([...imageChildren.values(), ...parent]);
          if (Object.keys(input.parameters || {}).length && (evidence.inputs.length !== 1 || !verifyParameters(evidence.inputs[0], true))) {
            if (!failure) fail('未获得唯一的原生生图参数回执，无法确认所选设置生效。请检查原生任务，避免重复计费。');
            return;
          }
          if (evidence.files.length) observe('generate_image', evidence.files);
          result.text = String(frame.result.response || result.text); finishAgy();
        }
      }
      return;
    }
    const params = object(frame.params) ? frame.params : {};
    if (frame.method && frame.id !== undefined) {
      if (frame.method === 'session/request_permission') {
        const tool = object(params.toolCall) ? params.toolCall : {};
        const name = calls.get(String(tool.toolCallId)) || toolName(tool, true);
        if (['ImageGen', 'ImageEdit'].includes(name) && !verifyParameters(tool.rawInput ?? callInputs.get(String(tool.toolCallId)))) return;
        const options = Array.isArray(params.options) ? params.options : [];
        const option = allowed.has(name) && options.find(o => o.kind === 'allow_once');
        send({ jsonrpc: '2.0', id: frame.id, result: { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } } });
        if (!option) fail(`原生媒体任务请求了未授权操作：${name || String(frame.method)}`);
      } else { send({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: 'Media session exposes no filesystem or terminal client operations' } }); }
      return;
    }
    if (frame.method === 'session/update' && object(params.update)) {
      if (params.sessionId !== result.sessionId) return;
      const update = params.update;
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const id = String(update.toolCallId), name = calls.get(id) || toolName(update);
        if (update.rawInput) {
          const args = unwrapNativeToolInput(update.rawInput);
          if (Object.keys(args).length) callInputs.set(id, { ...callInputs.get(id), ...args });
        }
        if (name) { calls.set(id, name); if (!allowed.has(name)) { fail(`原生媒体任务请求了未授权工具：${name}`); return; } }
        const completeInput = input.provider === 'qoder' ? !!update.rawInput
          : object(update._meta) && update._meta['codebuddy.ai/toolArgumentsComplete'] === true;
        if (update.status === 'pending' && completeInput && ['ImageGen', 'ImageEdit'].includes(name)
          && !verifyParameters(callInputs.get(id))) return;
        if (['ImageGen', 'ImageEdit', 'VideoGen'].includes(name) && !submission(id)) return;
        if (update.status === 'completed' && allowed.has(name)) {
          if (['ImageGen', 'ImageEdit'].includes(name) && !verifyParameters(callInputs.get(id), true)) return;
          observe(name, update.content || update.rawOutput);
        }
        if (update.status === 'failed') fail(JSON.stringify(update.content || update.rawOutput || `原生工具 ${name} 失败`));
      } else if (update.sessionUpdate === 'agent_message_chunk' && object(update.content)) {
        result.text = (result.text + String(update.content.text || '')).slice(-128000);
      }
      return;
    }
    if (typeof frame.id === 'number' && pending.has(frame.id)) {
      const waiting = pending.get(frame.id)!; pending.delete(frame.id);
      if (object(frame.error)) waiting.reject(new Error(safeMediaError(JSON.stringify(frame.error) + '\n' + stderr)));
      else waiting.resolve(object(frame.result) ? frame.result : {});
    }
  };
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk; let index;
    while ((index = buffer.indexOf('\n')) >= 0) { try { consume(buffer.slice(0, index)); } catch (error) { fail(error); } buffer = buffer.slice(index + 1); }
    if (buffer.length > 8 * 1024 * 1024) fail('原生媒体数据帧过大');
  });
  child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8000); });
  child.on('error', fail); child.stdin.on('error', fail);
  child.on('close', code => { if (!ended) fail(stderr || `原生媒体进程提前退出 (${String(code)})`); });
  const abort = () => fail('媒体生成已取消或超过等待时限');
  input.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => fail('原生媒体任务超过 20 分钟，请重新拉取结果后再决定是否重试'), 20 * 60000);
  try {
    if (input.signal.aborted) throw new Error('已取消');
    if (input.provider === 'antigravity') {
      await new Promise<void>((resolve, reject) => {
        finishAgy = resolve; failAgy = reject;
        send({ event: 'user', message: { content: input.prompt } }); child.stdin.end();
      });
    } else {
      const initialized = await request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'oxlyc-native-media', version: '1.0.0' } });
      if (initialized.protocolVersion !== 1) throw new Error('原生媒体 ACP 协议版本不兼容');
      const session = await request('session/new', { cwd: input.workDir, mcpServers: [] });
      if (typeof session.sessionId !== 'string') throw new Error('原生客户端未创建媒体会话');
      result.sessionId = session.sessionId; input.onProgress?.({ sessionId: result.sessionId });
      const done = await Promise.race([
        request('session/prompt', { sessionId: result.sessionId, prompt: [{ type: 'text', text: input.prompt }] }),
        imageComplete.then(() => ({ stopReason: 'end_turn' }) as Json),
      ]);
      const meta = object(done._meta) ? done._meta : {};
      if (done.stopReason !== 'end_turn' || meta['codebuddy.ai/errorMessage']) throw new Error(safeMediaError(meta['codebuddy.ai/errorMessage'] || done.stopReason));
      // Qoder owns the asynchronous task and injects completion notifications.
      // Keep its process alive, inspect its downloaded output, and never spend
      // additional model turns polling a task the native tool says not to poll.
      for (let attempt = 0; input.kind === 'video' && input.provider === 'qoder' && result.toolNames.includes('VideoGen')
        && !input.outputReady?.() && !failure && attempt < 120; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
    if (failure) throw failure;
    if (!parametersVerified) throw new Error('没有原生参数执行回执，无法确认所选设置生效。请检查原生任务，避免重复计费。');
    if (!result.toolNames.some(name => /ImageGen|VideoGen|generate_image|image_generation|imagegen|image_generator/.test(name))) throw new Error('原生客户端没有执行媒体生成工具：' + result.text.slice(-600));
    return result;
  } finally {
    ended = true; clearTimeout(timer); input.signal.removeEventListener('abort', abort);
    child.stdin.end(); child.kill();
  }
}
