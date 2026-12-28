import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { completeLibtvSubmission, queryLibtvOperation, trackLibtvWriter } from './libtvTaskResult';
import { executeProcessOperation } from './processOperation';
import { normalizeLibtvOutput } from './libtvOutput';
import { LIBTV_CURATED_MAPPINGS } from './libtv';

const mock = vi.hoisted(() => ({ root: '', cli: vi.fn(), remember: vi.fn(), bind: vi.fn() }));
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => mock.root }));
vi.mock('./libtvProcess', () => ({ resolveLibtvBin: () => 'fixture-cli', runLibtvCli: mock.cli }));
vi.mock('./libtvCanvasBinding', () => ({ rememberLibtvResultCanvas: mock.remember, ensureLibtvCanvas: mock.bind }));

const node = 'i-EA5nNfUBie';
const task = '20261123114003122015312';
const original = ['node', node, '-p', 'canvas-A'];
const reason = '生成失败，积分将会在2小时内返还，请稍后重试';
const partial = 'https://cdn.example/partial.png';
const final = 'https://cdn.example/final.png';
const shell = (stdout: string, stderr = '', code = 0) => ({ stdout, stderr, code });
const packet = (taskInfo?: Record<string, unknown>, url: string[] = []) =>
  JSON.stringify({ nodeKey: node, data: { type: 'image', params: { prompt: 'PRIVATE PROMPT', imageList: [{ url: partial }] }, url, taskInfo } });
const submit = (out: ReturnType<typeof shell>) => completeLibtvSubmission(out, 'project-A', 'canvas-A', 'image', 'fixture-cli');
const pollThroughProfile = (id: string) => executeProcessOperation({
  projectId: 'project-A', writeAsset: vi.fn(), context: { providerMeta: { task_id: id } },
  process: LIBTV_CURATED_MAPPINGS[0].query.process!,
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.root = mkdtempSync(path.join(os.tmpdir(), 'libtv-receipts-'));
});
afterEach(() => { rmSync(mock.root, { recursive: true, force: true }); });

it('reports the original provider rejection and long task id directly from stderr JSON', async () => {
  const failed = packet({ status: 3, failedReason: reason, taskId: task }).replace(JSON.stringify(task), task);
  const response = await submit(shell(packet(), failed, 1));
  expect(response).toMatchObject({ gen_status: 'failed', fail_reason: reason, submit_id: task, video_url: [] });
  expect(JSON.stringify(response)).not.toContain('PRIVATE PROMPT');
  expect(mock.cli).not.toHaveBeenCalled();
});

it('reads the exact node once when the CLI exits with only its create receipt', async () => {
  mock.cli.mockResolvedValue(shell(packet({ status: 3, failedReason: reason, taskId: task })));
  const response = await submit(shell(packet(), 'operation failed', 1));
  expect(response).toMatchObject({ gen_status: 'failed', fail_reason: reason, submit_id: task });
  expect(mock.cli.mock.calls.map(([args]) => args)).toEqual([original]);
});

it('submits just once through the existing model profile and returns the reason from its original node', async () => {
  mock.bind.mockResolvedValue('canvas-A');
  mock.cli.mockResolvedValueOnce(shell(JSON.stringify({ schema: { properties: { count: [4] } } })))
    .mockResolvedValueOnce(shell(packet(), 'operation failed', 1))
    .mockResolvedValueOnce(shell(packet({ status: 3, taskId: task, failedReason: reason })));
  const { response } = await executeProcessOperation({ projectId: 'project-A', writeAsset: vi.fn(),
    process: LIBTV_CURATED_MAPPINGS[0].create.process!, context: {
      model: { kind: 'image', meta: { modelName: 'Style Image V8.2' } },
      request: { prompt: 'sample', params: {} },
    },
  });
  expect(response).toMatchObject({ gen_status: 'failed', fail_reason: reason, submit_id: task });
  const commands = mock.cli.mock.calls.map(([args]) => args);
  expect(commands).toHaveLength(3);
  expect(commands[0]).toEqual(['model', 'Style Image V8.2']);
  expect(commands[1]).toEqual(expect.arrayContaining(['create', 'count=4', '--run']));
  expect(commands[2]).toEqual(original);
});

it.each([['text2image', '1:2'], ['image2image', '9:21']])('sends %s with ratio %s once and reports a LibTV rejection', async (modeType, ratio) => {
  const schema = {
    properties: { ratio: ['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '21:9'], quality: ['1.5K', '2K', '3K'], count: [1, 2, 4] },
    config: { settings: ['quality', 'ratio'] },
  };
  const rejection = `Error: unsupported ratio ${ratio}`;
  mock.bind.mockResolvedValue('canvas-A');
  mock.cli.mockResolvedValueOnce(shell(JSON.stringify({ schema })))
    .mockResolvedValueOnce(shell('', rejection, 1));
  await expect(executeProcessOperation({
    projectId: 'project-A', writeAsset: vi.fn(), process: LIBTV_CURATED_MAPPINGS[0].create.process!,
    context: {
      model: { kind: 'image', meta: { modelName: 'Seedream 5.5' } },
      request: { prompt: 'sample', params: { ratio, quality: '2K', modeType } },
    },
  })).rejects.toThrow(rejection);
  const commands = mock.cli.mock.calls.map(([args]) => args);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(['model', 'Seedream 5.5']);
  expect(commands[1]).toEqual(expect.arrayContaining(['create', `modeType=${modeType}`, 'quality=2K', '--run']));
  expect(commands[1].filter((arg: string) => arg.startsWith('ratio='))).toEqual([`ratio=${ratio}`]);
});

it('persists pending ownership, ignores partial images, and only reads the original node on resume', async () => {
  mock.cli.mockResolvedValueOnce(shell(packet({ status: 1, loading: true, taskId: task }, [partial])));
  const pending = await submit(shell(packet()));
  expect(pending).toMatchObject({ gen_status: 'running', submit_id: task, video_url: [] });
  const writer = new AbortController();
  const untrack = trackLibtvWriter('canvas-A', node, writer);
  mock.cli.mockResolvedValueOnce(shell(packet({ status: 2, loading: false, taskId: task }, [final])));
  const { response } = await pollThroughProfile(pending.submit_id);
  expect(response).toMatchObject({ gen_status: 'success', submit_id: task, video_url: [final] });
  expect(mock.cli.mock.calls.map(([args]) => args)).toEqual([original, original]);
  expect(mock.remember).toHaveBeenCalledWith([final], 'canvas-A');
  expect(mock.bind).not.toHaveBeenCalled();
  expect(writer.signal.aborted).toBe(true);
  untrack();
});

it('retains the node when a first status read is unavailable and the provider task number appears later', async () => {
  mock.cli.mockResolvedValueOnce(shell('', 'offline', 1));
  const pending = await submit(shell(packet()));
  expect(pending.gen_status).toBe('running');
  expect(pending.submit_id).toContain(node);
  mock.cli.mockResolvedValueOnce(shell(packet({ status: 1, taskId: task })));
  expect((await pollThroughProfile(pending.submit_id)).response).toMatchObject({ gen_status: 'running', submit_id: pending.submit_id });
  mock.cli.mockResolvedValueOnce(shell(packet({ status: 2, taskId: 'another-task' }, [final])));
  await expect(pollThroughProfile(pending.submit_id)).rejects.toThrow(/任务已变更/);
  expect(mock.remember).not.toHaveBeenCalled();
});

it('never looks up a different project or opens a canvas from a legacy placeholder id', async () => {
  await submit(shell(packet({ status: 2, taskId: task }, [final])));
  await expect(queryLibtvOperation('project-B', task)).rejects.toThrow(/没有.*原节点记录/);
  await expect(pollThroughProfile('libtv')).rejects.toThrow(/没有.*原节点记录/);
  expect(mock.cli).not.toHaveBeenCalled();
  expect(mock.bind).not.toHaveBeenCalled();
});

it('reports an explicit command error without exposing the request or inventing a task number', async () => {
  const out = shell('{"data":{"prompt":"PRIVATE PROMPT"}}', 'Error: login expired', 1);
  await expect(submit(out)).rejects.toThrow('Error: login expired');
  expect(normalizeLibtvOutput(out.stdout, out.stderr).submitId).toBe('');
  expect(mock.cli).not.toHaveBeenCalled();
});
