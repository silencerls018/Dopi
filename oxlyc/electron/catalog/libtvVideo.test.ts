import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLibtvVideoJob, getLibtvVideoModels, retrieveLibtvVideoJob, startLibtvVideo } from './libtvVideo';
import type { LibtvVideoInput } from './libtvVideoContract';
const mocks = vi.hoisted(() => ({ root: '', cli: vi.fn(), find: vi.fn(), importAsset: vi.fn(), project: vi.fn() }));
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => mocks.root }));
vi.mock('../projects/repository', () => ({ readProject: mocks.project }));
vi.mock('../assets/projectAssetStore', () => ({ importRemoteAsset: mocks.importAsset }));
vi.mock('./libtvProcess', () => ({ resolveLibtvBin: () => 'fixture-cli', runLibtvCli: mocks.cli }));
vi.mock('./libtvDownloadFallback', () => ({ findLibtvOutputNode: mocks.find }));
vi.mock('./libtvCanvasBinding', () => ({ rememberLibtvResultCanvas: vi.fn() }));

describe('LibTV video processing', () => {
  let input: LibtvVideoInput;
  beforeEach(() => {
    vi.resetAllMocks(); mocks.root = mkdtempSync(path.join(os.tmpdir(), 'libtv-video-test-'));
    input = { requestId: randomUUID(), projectId: 'project-A', sourceUrl: 'https://libtv-res.liblib.art/original.mp4', action: 'hd', model: 'Super HD' };
    mocks.project.mockReturnValue({ id: 'project-A' });
    mocks.find.mockResolvedValue({ canvasUuid: 'original-canvas', nodeId: 'original-node' });
    mocks.importAsset.mockResolvedValue({ data: { url: 'oxlyc-local://asset/project-A/result.mp4' } });
    mocks.cli.mockImplementation(async (args: string[]) => {
      let value: unknown = {};
      if (args.includes('--help')) return { code: 0, stdout: '--node --project --model', stderr: '' };
      if (args[0] === 'account') value = { activeAccount: { accountId: 'account-1' } };
      else if (args[0] === 'node') value = { type: 'video' };
      else if (args[2] === 'list') value = { defaultModelKey: 'hd-1', models: [{ modelKey: 'hd-1', modelName: 'Super HD' }] };
      else if (args[0] === 'video') value = { ok: true, nodeKey: 'new-node', status: 2, url: ['https://libtv-res.liblib.art/final.mp4'] };
      return { code: 0, stdout: JSON.stringify(value), stderr: '' };
    });
  });
  afterEach(() => rmSync(mocks.root, { recursive: true, force: true }));
  const submitted = () => mocks.cli.mock.calls.filter(([args]) => args[0] === 'video' && args.includes('-n'));
  const completed = async () => { await vi.waitFor(() => expect(getLibtvVideoJob(input).url).toBeTruthy()); return getLibtvVideoJob(input); };

  it('reads the actual HD catalog and uses the original node/canvas, saving a new local output', async () => {
    expect(await getLibtvVideoModels()).toMatchObject({ models: [{ modelName: 'Super HD' }] });
    startLibtvVideo(input); const job = await completed();
    expect(submitted()).toHaveLength(1);
    expect(submitted()[0]).toEqual([['video', 'hd', '-n', 'original-node', '-p', 'original-canvas', '--model', 'Super HD'], { bin: 'fixture-cli', timeoutMs: 0 }]);
    expect(job.nodeId).toBe('new-node'); expect(job.canvasUuid).toBe('original-canvas');
    expect(mocks.importAsset).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-A' }));
  });
  it('deduplicates IPC retries and repeated retrieval without another paid submission', async () => {
    startLibtvVideo(input); startLibtvVideo(input); await completed();
    startLibtvVideo(input); await retrieveLibtvVideoJob(input); expect(submitted()).toHaveLength(1);
  });
  it('uses the official final command and does not change draft parameters', async () => {
    input.action = 'final'; delete input.model; startLibtvVideo(input); await completed();
    expect(submitted()[0][0]).toEqual(['video', 'final', '-n', 'original-node', '-p', 'original-canvas']);
  });
  it('retains paid output after download failure; retrieval only retries the download', async () => {
    mocks.importAsset.mockRejectedValueOnce(new Error('network')); startLibtvVideo(input);
    await vi.waitFor(() => expect(getLibtvVideoJob(input).error).toContain('network'));
    await vi.waitFor(async () => expect((await retrieveLibtvVideoJob(input)).url).toBeTruthy());
    expect(submitted()).toHaveLength(1); expect(mocks.importAsset).toHaveBeenCalledTimes(2);
  });
  it('rejects cross-project retrieval and mismatched request-ID reuse', async () => {
    startLibtvVideo(input); await completed();
    expect(() => getLibtvVideoJob({ ...input, projectId: 'project-B' })).toThrow();
    expect(() => startLibtvVideo({ ...input, action: 'final' })).toThrow();
  });
  it('does not submit when the remote source cannot be resolved', async () => {
    mocks.find.mockRejectedValue(new Error('source missing')); startLibtvVideo(input);
    await vi.waitFor(() => expect(getLibtvVideoJob(input).state).toBe('failed')); expect(submitted()).toHaveLength(0);
  });
  it('does not submit a stale model or a deleted local project', async () => {
    input.model = 'removed'; startLibtvVideo(input);
    await vi.waitFor(() => expect(getLibtvVideoJob(input).state).toBe('failed')); expect(submitted()).toHaveLength(0);
    mocks.project.mockReturnValue(null); expect(() => startLibtvVideo({ ...input, requestId: randomUUID() })).toThrow();
  });
  it('does not submit after an account switch', async () => {
    const original = mocks.cli.getMockImplementation()!; let accounts = 0;
    mocks.cli.mockImplementation((args, options) => args[0] === 'account'
      ? Promise.resolve({ code: 0, stdout: JSON.stringify({ activeAccount: { accountId: ++accounts === 1 ? 'A' : 'B' } }), stderr: '' }) : original(args, options));
    startLibtvVideo(input); await vi.waitFor(() => expect(getLibtvVideoJob(input).state).toBe('failed')); expect(submitted()).toHaveLength(0);
  });

  it('does not accept a failed terminal response containing a stale URL', async () => {
    const original = mocks.cli.getMockImplementation()!;
    mocks.cli.mockImplementation((args, options) => args[0] === 'video' && args.includes('-n')
      ? Promise.resolve({ code: 0, stdout: JSON.stringify({ ok: false, status: 3, failedReason: 'rejected', url: [input.sourceUrl] }), stderr: '' }) : original(args, options));
    startLibtvVideo(input);
    await vi.waitFor(() => expect(getLibtvVideoJob(input).state).toBe('failed'));
    expect(getLibtvVideoJob(input).error).toBe('rejected'); expect(mocks.importAsset).not.toHaveBeenCalled();
  });

  it('uses the terminal result when the official CLI prints several JSON objects', async () => {
    const original = mocks.cli.getMockImplementation()!;
    mocks.cli.mockImplementation(async (args, options) => {
      const result = await original(args, options);
      return args[0] === 'video' && args.includes('-n') ? { ...result, stdout: JSON.stringify({ url: [input.sourceUrl] }) + '\nwaiting\n' + result.stdout } : result;
    });
    startLibtvVideo(input); const job = await completed();
    expect(job.providerUrl).toBe('https://libtv-res.liblib.art/final.mp4');
  });
});
