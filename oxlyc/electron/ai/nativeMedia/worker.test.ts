import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
vi.mock('./inventory', () => ({ mediaEntry: vi.fn() }));
vi.mock('../qoderAgent/service', () => ({ readQoderAgentSettings: () => ({ model: 'Auto' }) }));
import { runNativeMedia, safeMediaError, nativeToolFailure } from './worker';
import { buildNativeMediaArgs } from './launch';
import { accountInUse, beginAccountChange } from '../nativeCanvas/usage';

function peer(onPrompt: (emit: (value: unknown) => void, requestId: number) => void) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  const sent: { id?: number; method?: string; result?: { outcome?: { outcome: string; optionId?: string } } }[] = [];
  const emit = (value: unknown) => child.stdout.write(JSON.stringify(value) + '\n');
  child.stdin.on('data', chunk => {
    const frame = JSON.parse(String(chunk)); sent.push(frame);
    queueMicrotask(() => {
      if (frame.method === 'initialize') emit({ id: frame.id, result: { protocolVersion: 1 } });
      if (frame.method === 'session/new') emit({ id: frame.id, result: { sessionId: 'test-session' } });
      if (frame.method === 'session/prompt') onPrompt(emit, frame.id);
      if (frame.event === 'user') onPrompt(emit, 0);
    });
  });
  return { child: child as unknown as ChildProcessWithoutNullStreams, sent, emit };
}
const input = () => ({ provider: 'workbuddy' as const, kind: 'image' as const, workDir: '/media-test', model: 'default', references: [], prompt: 'boat', signal: new AbortController().signal });
const update = (data: Record<string, unknown>) => ({ method: 'session/update', params: { sessionId: 'test-session', update: data } });

describe('native media protocol', () => {
  it('guards shared logins until the media process finishes or fails', async () => {
    const release = beginAccountChange('workbuddy')!;
    const launch = vi.fn(() => { expect(accountInUse('workbuddy')).toBe(true); throw new Error('launch failure'); });
    try {
      await expect(runNativeMedia(input(), launch)).rejects.toThrow('账号操作');
      expect(launch).not.toHaveBeenCalled();
    } finally { release(); }
    await expect(runNativeMedia(input(), launch)).rejects.toThrow('launch failure');
    expect(accountInUse('workbuddy')).toBe(false);
  });
  it('finishes after a verified native image is saved without waiting for another reasoning turn', async () => {
    const server = peer(emit => {
      emit(update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: 'ImageGen', status: 'completed', rawInput: { size: '1536x1024' }, rawOutput: '/media-test/output/image.png' }));
    });
    const result = await runNativeMedia({ ...input(), parameters: { size: '1536x1024' }, outputReady: () => true }, () => server.child);
    expect(result.toolNames).toEqual(['ImageGen']);
  });
  it('records exact parameters from a completed native call, not the generated prompt', async () => {
    const progress = vi.fn();
    const server = peer((emit, id) => {
      emit(update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: 'ImageGen', status: 'pending', rawInput: { size: '1536x1024', revise: false } }));
      emit(update({ sessionUpdate: 'tool_call_update', toolCallId: 'image', status: 'completed', rawOutput: '/media-test/output/image.png' }));
      emit({ id, result: { stopReason: 'end_turn' } });
    });
    await runNativeMedia({ ...input(), parameters: { size: '1536x1024', revise: false }, onProgress: progress }, () => server.child);
    expect(progress).toHaveBeenCalledWith({ parameterReceipt: { size: '1536x1024', revise: false } });
  });
  it('refuses a native approval when the model omitted the selected parameter', async () => {
    const server = peer(emit => {
      emit(update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: 'ImageGen', rawInput: { prompt: 'use 1536x1024' } }));
      emit({ method: 'session/request_permission', id: 99, params: { toolCall: { toolCallId: 'image' }, options: [{ kind: 'allow_once', optionId: 'once' }] } });
    });
    await expect(runNativeMedia({ ...input(), parameters: { size: '1536x1024' } }, () => server.child)).rejects.toThrow('所选参数');
    expect(server.sent.some(frame => frame.id === 99 && frame.result?.outcome?.outcome === 'selected')).toBe(false);
  });
  it('rejects a completed image when its native arguments mismatch even without a permission request', async () => {
    const server = peer((emit, id) => {
      emit(update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: 'ImageGen', status: 'completed', rawInput: { size: '1024x1024' }, rawOutput: '/media-test/output/image.png' }));
      emit({ id, result: { stopReason: 'end_turn' } });
    });
    await expect(runNativeMedia({ ...input(), parameters: { size: '1536x1024' } }, () => server.child)).rejects.toThrow('所选参数');
  });
  it('waits for complete deferred arguments and approves only the discovered image tool', async () => {
    const server = peer((emit, id) => {
      emit(update({ sessionUpdate: 'tool_call_update', toolCallId: 'image', rawInput: { toolName: 'Image' }, _meta: { 'codebuddy.ai/toolName': 'DeferExecuteTool' } }));
      emit(update({ sessionUpdate: 'tool_call', status: 'pending', toolCallId: 'image', rawInput: { toolName: 'ImageGen' }, _meta: { 'codebuddy.ai/toolName': 'DeferExecuteTool', 'codebuddy.ai/toolArgumentsComplete': true } }));
      emit({ method: 'session/request_permission', id: 99, params: { toolCall: { toolCallId: 'image' }, options: [{ kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' }] } });
      emit(update({ sessionUpdate: 'tool_call_update', toolCallId: 'image', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '/media-test/output/boat.png' } }] }));
      emit({ id, result: { stopReason: 'end_turn' } });
    });
    const result = await runNativeMedia(input(), () => server.child);
    expect(result.toolNames).toEqual(['ImageGen']);
    expect(server.sent.find(f => f.id === 99)?.result?.outcome).toEqual({ outcome: 'selected', optionId: 'once' });
  });
  it('does not treat tool discovery or assistant claims as media generation', async () => {
    const server = peer((emit, id) => {
      emit(update({ sessionUpdate: 'tool_call', toolCallId: 'search', title: 'ToolSearch', status: 'completed', content: 'ImageGen schema' }));
      emit(update({ sessionUpdate: 'agent_message_chunk', content: { text: 'Saved boat.png' } }));
      emit({ id, result: { stopReason: 'end_turn' } });
    });
    await expect(runNativeMedia(input(), () => server.child)).rejects.toThrow('没有执行媒体生成工具');
  });
  it('rejects deferred command execution', async () => {
    const server = peer(emit => emit(update({ sessionUpdate: 'tool_call', toolCallId: 'cmd', rawInput: { toolName: 'Bash' }, _meta: { 'codebuddy.ai/toolName': 'DeferExecuteTool', 'codebuddy.ai/toolArgumentsComplete': true } })));
    await expect(runNativeMedia(input(), () => server.child)).rejects.toThrow('未授权工具：Bash');
  });
  it('fails on native errors instead of retrying paid generation', async () => {
    const server = peer(emit => emit(update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: 'ImageGen', status: 'failed', rawOutput: 'quota exhausted' })));
    await expect(runNativeMedia(input(), () => server.child)).rejects.toThrow('quota exhausted');
    expect(server.sent.filter(f => f.method === 'session/prompt')).toHaveLength(1);
  });
  it('uses the actual Antigravity event input and uppercase completion status', async () => {
    const server = peer(emit => {
      emit({ event: 'step_update', step_update: { conversation_id: 'agy-test', step_type: 'tool', tool_name: 'generate_image', state: 'DONE', tool_info: { output: '/media-test/output/boat.png' } } });
      emit({ event: 'result', result: { status: 'SUCCESS' } });
    });
    const result = await runNativeMedia({ ...input(), provider: 'antigravity' }, () => server.child);
    expect(server.sent[0]).toEqual({ event: 'user', message: { content: 'boat' } });
    expect(result.toolNames).toEqual(['generate_image']);
  });
  it('media sessions use narrow native tool scopes without changing text launches', () => {
    const args = buildNativeMediaArgs({ ...input(), provider: 'qoder' });
    expect(args).toContain('ImageGen'); expect(args).not.toContain('--no-session-persistence');
    expect(args.join(' ')).not.toMatch(/skip-permissions|bypassPermissions/);
  });
  it('redacts credentials in native failures', () => expect(safeMediaError('Bearer abc access_token=xyz')).not.toMatch(/abc|xyz/));
  it('recognizes Qoder failure receipts even when ACP labels the tool completed', () => {
    expect(nativeToolFailure('VideoGenRetrieve', [{ type: 'content', content: { type: 'text', text: 'Video generation failed.\nError: video_upload_failed' } }])).toContain('video_upload_failed');
    expect(nativeToolFailure('ToolSearch', 'Error: an example in a tool schema')).toBe('');
  });
  it('stops a second paid submission in the same media job', async () => {
    const server = peer(emit => {
      for (const id of ['first','second']) emit(update({ sessionUpdate: 'tool_call', toolCallId: id, title: 'ImageGen', status: 'pending' }));
    });
    await expect(runNativeMedia(input(), () => server.child)).rejects.toThrow('避免重复扣费');
  });
});
