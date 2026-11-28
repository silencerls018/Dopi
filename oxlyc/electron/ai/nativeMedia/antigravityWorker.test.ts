import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./inventory', () => ({ mediaEntry: vi.fn() }));
vi.mock('../qoderAgent/service', () => ({ readQoderAgentSettings: () => ({ model: 'Auto' }) }));
import { runNativeMedia } from './worker';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const childId = '5d1e4064-28b6-4e31-8ea3-c4fcac36fd24';
function receipt(ratio = '1:1', generated = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-agy-dispatch-')); roots.push(root);
  vi.spyOn(os, 'homedir').mockReturnValue(root);
  const log = path.join(root, '.gemini/antigravity-cli/brain', childId, '.system_generated/logs/transcript.jsonl');
  const file = path.join(root, 'image.png');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, [
    generated ? { tool_calls: [{ name: 'generate_image', args: { AspectRatio: JSON.stringify(ratio) } }] } : { content: `Saved ${file}` },
    { type: 'GENERIC', status: 'DONE', media: [{ mime_type: 'image/png', uri: pathToFileURL(file).href }] },
  ].map(value => JSON.stringify(value)).join('\n'));
  return { type_name: 'image-generator', conversation_id: childId, log_uri: pathToFileURL(log).href };
}
const step = (data: Record<string, unknown>) => ({ event: 'step_update', step_update: {
  conversation_id: 'parent', step_index: 2, state: 'DONE', ...data,
} });
const dispatch = (parameters: unknown = { TypeName: 'image-generator' }, extra: Record<string, unknown> = {}) => step({
  step_type: 'tool', tool_name: 'invoke_subagent', tool_info: { parameters }, ...extra,
});
function run(frames: unknown[], parameters = { AspectRatio: '1:1' }) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  child.stdin.once('data', () => queueMicrotask(() => {
    for (const frame of [...frames, { event: 'result', result: { status: 'SUCCESS' } }]) {
      if (child.kill.mock.calls.length) break;
      child.stdout.write(JSON.stringify(frame) + '\n');
    }
  }));
  const progress = vi.fn();
  const result = runNativeMedia({ provider: 'antigravity', kind: 'image', workDir: '/media-test', model: 'default',
    references: [], prompt: 'boat', parameters, signal: new AbortController().signal, onProgress: progress,
  }, () => child as unknown as ChildProcessWithoutNullStreams);
  return { result, progress };
}

describe('Antigravity native image dispatch compatibility', () => {
  it('accepts current single-image invocation and deduplicates tool/subagent updates and receipts', async () => {
    const child = receipt();
    const completed = step({ step_type: 'subagent', subagent_info: { subagents: [child] } });
    const { result, progress } = run([
      dispatch({ TypeName: 'image-generator', Role: 'Image Generator', Prompt: 'boat' }, { state: 'ACTIVE' }),
      completed, dispatch({}), completed,
    ]);
    expect((await result).toolNames).toEqual(['image-generator', 'generate_image']);
    expect(progress.mock.calls.filter(([event]) => event.toolName === 'image-generator')).toHaveLength(1);
    expect(progress).toHaveBeenCalledWith({ parameterReceipt: { AspectRatio: '1:1' } });
  });

  it('keeps supporting legacy subagent-only events', async () => {
    const child = receipt();
    const { result } = run([step({ step_type: 'subagent', subagent_info: { subagents: [child] } })]);
    expect((await result).toolNames).toContain('generate_image');
  });

  it('decodes individually JSON-encoded native dispatch fields before validating targets', async () => {
    const child = receipt();
    const { result } = run([
      dispatch({ TypeName: JSON.stringify('image-generator'), Role: JSON.stringify('Image Generator'), Prompt: JSON.stringify('boat') }, { state: 'ACTIVE' }),
      step({ step_type: 'subagent', subagent_info: { subagents: [child] } }),
    ]);
    expect((await result).toolNames).toEqual(['image-generator', 'generate_image']);
  });

  it('accepts a single image in the legacy Subagents arguments', async () => {
    const child = receipt();
    const { result } = run([dispatch({ Subagents: [{ TypeName: 'image-generator' }] }, { subagent_info: { subagents: [child] } })]);
    expect((await result).toolNames).toContain('generate_image');
  });

  it('waits for structured target details on an ACTIVE dispatch', async () => {
    const child = receipt();
    const { result } = run([dispatch({}, { state: 'ACTIVE', subagent_info: { subagents: [] } }), dispatch({}, { subagent_info: { subagents: [child] } })]);
    expect((await result).toolNames).toContain('generate_image');
  });

  it.each([
    { TypeName: 'research' },
    { TypeName: 'self', Role: 'image-generator' },
    { TypeName: 'self', Subagents: [{ TypeName: 'image-generator' }] },
    { Subagents: [{ TypeName: 'image-generator' }, { TypeName: 'image-generator' }] },
    { Subagents: [] },
  ])('rejects non-image or multiple targets: %j', async parameters => {
    await expect(run([dispatch(parameters)]).result).rejects.toThrow('仅允许一个 image-generator');
  });

  it('rejects conflicting target metadata even if child metadata names an image generator', async () => {
    const child = receipt();
    await expect(run([dispatch({ TypeName: 'self' }, { subagent_info: { subagents: [child] } })]).result)
      .rejects.toThrow('仅允许一个 image-generator');
  });

  it.each(['ACTIVE', 'DONE'])('does not accept a %s invocation without target evidence', async state => {
    await expect(run([dispatch({}, { state })]).result).rejects.toThrow('无法确认原生生图调度');
  });

  it('stops a second dispatch even when it names the same generator', async () => {
    await expect(run([dispatch(), dispatch(undefined, { step_index: 4 })]).result).rejects.toThrow('避免重复扣费');
  });

  it('does not mistake delegation or a prose path for a successful image execution', async () => {
    const child = receipt('1:1', false);
    await expect(run([dispatch(undefined, { subagent_info: { subagents: [child] } })]).result)
      .rejects.toThrow('未获得唯一的原生生图参数回执');
  });

  it('still checks the actual generated image arguments against the selected ratio', async () => {
    const child = receipt('16:9');
    await expect(run([dispatch(undefined, { subagent_info: { subagents: [child] } })]).result).rejects.toThrow('所选参数');
  });

  it('surfaces a dispatch failure without retrying', async () => {
    await expect(run([dispatch(undefined, { tool_info: { parameters: { TypeName: 'image-generator' }, error: { message: 'quota exhausted' } } })]).result)
      .rejects.toThrow('quota exhausted');
  });
});
