import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NativeMediaKind } from './contract';
import { runDoubaoMedia, type DoubaoMediaInput } from '../doubaoAgent/media';
import { setNativeMediaEnabled } from './service';
import * as mediaService from './service';
import { runTask, fetchTaskResult, taskCache, createProject, saveProject, findTaskMapping, upsertModelCatalogMapping, writeAsset } from '../../runtime';
import { assertAndConsumeSpendGrant, mintSpendGrant } from '../../spendGrant';
import * as jsonFile from '../../jsonFile';
import { confirmDoubaoVideo, reviewDoubaoVideo } from './jobs';
import { absolutePathFromLocalAssetUrl } from '../../assets/localAssetFile';
import { resumeDoubaoMedia, reviewDoubaoMedia, submitDoubaoMedia } from '../doubaoAgent/runtime';
import { runNativeMedia } from './worker';
import { probeMediaMetadata } from '../../export/mediaProbe';
import { hardenedFetch } from '../../hardenedFetch';
import { doubaoConfirmationGrantKey, doubaoMediaPauseMessages, doubaoMediaPauseReason } from '../../shared/doubaoMediaPause';

const fixture = vi.hoisted(() => ({
  root: '', transparent: true, lock45: false, width: 1280, height: 720,
  png: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64'),
  mp4: Buffer.concat([Buffer.from('000000206674797069736f6d', 'hex'), Buffer.alloc(100)]),
}));
vi.mock('electron', async importActual => ({
  ...await importActual<typeof import('electron')>(),
  nativeImage: {
    createFromPath: () => ({ isEmpty: () => false, getSize: () => ({ width: fixture.width, height: fixture.height }),
      toBitmap: () => Buffer.from([0, 0, 0, fixture.transparent ? 0 : 255]) }),
    createFromBuffer: (bytes: Buffer) => ({
      isEmpty: () => bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a',
      getSize: () => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }),
    }),
  },
}));
vi.mock('../doubaoAgent/runtime', () => ({
  discoverDoubaoLocation: async () => ({}),
  probeDoubaoMedia: async () => ({ account: 'a'.repeat(64), version: '1.0.0', options: {
    image: [
      { id: 'seedream-5.5', name: 'Seedream 5.5', model: 'image-key', ratios: ['auto', '16:9', '1:1'], backgrounds: ['disable', 'enable'] },
      { id: 'seedream-4.5', name: 'Seedream 4.5', model: 'old-key', ratios: ['auto', '16:9'], backgrounds: [], locked: fixture.lock45 },
    ],
    video: [
      { id: 'seedance-2.0-fast', name: 'Seedance 2.0 Fast', model: 'video-key', ratios: ['auto', '9:16'], durations: [4, 15],
        maxReferences: 10, maxVideoReferences: 1, maxVideoSeconds: 15 },
      { id: 'seedance-2.0-mini', name: 'Seedance 2.0 Mini', model: 'mini-key', ratios: ['auto', '9:16'], durations: [4, 15],
        maxReferences: 1 },
      { id: 'seedance-2.5', name: 'Seedance 2.5', model: 'new-video-key', ratios: ['auto', '9:16'], durations: [4, 30],
        maxReferences: 30, maxVideoReferences: 10, maxAudioReferences: 10, maxMediaSeconds: 16, maxMediaReferences: 10 },
    ],
  } }),
  resumeDoubaoMedia: vi.fn(),
  reviewDoubaoMedia: vi.fn(async () => ({ token: 'e'.repeat(64), text: 'PRIVATE_CONFIRMATION_RECAP' })),
  submitDoubaoMedia: vi.fn(async (input: DoubaoMediaInput) => {
    input.onSubmitted?.('492');
    return { conversationId: '492', url: `https://media.byteimg.com/${input.kind}?token=test` };
  }),
}));
vi.mock('../../hardenedFetch', () => ({
  hardenedFetch: vi.fn(async (url: string) => ({ bytes: url.includes('/image?') ? fixture.png : fixture.mp4, truncated: false })),
}));
vi.mock('../../export/mediaProbe', () => ({
  probeMediaMetadata: vi.fn(async () => ({ kind: 'video', width: 720, height: 1280, durationSeconds: 4.04 })),
}));
vi.mock('./worker', async importActual => ({ ...await importActual<typeof import('./worker')>(), runNativeMedia: vi.fn() }));

let projectId = '';
beforeEach(() => {
  fixture.root = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-job-'));
  fixture.transparent = true;
  fixture.lock45 = false;
  fixture.width = 1280;
  fixture.height = 720;
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(fixture.root, 'settings'));
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(fixture.root, 'projects'));
  vi.stubGlobal('fetch', vi.fn());
  projectId = createProject({ parentPath: fixture.root, name: 'Project', payload: {} }).id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fs.rmSync(fixture.root, { recursive: true, force: true });
});

function payload(kind: NativeMediaKind, params: Record<string, unknown> = {}) {
  const vendor = `doubao-native-${kind}`;
  const modelKey = `${vendor}/${kind === 'image' ? 'seedream-5.5' : 'seedance-2.0-fast'}`;
  const extras = { modelKey, projectId, nodeId: 'n1', nodeTitle: '海面', sceneName: 'A',
    deferAssetLocalization: true, grantId: mintSpendGrant({ nodeIds: ['n1'], maxAttemptsPerNode: 1 }), ...params };
  return { vendor, request: { kind: `text_to_${kind}`, prompt: '晚霞、帆船', extras } };
}

function editPayload(referenceImages: string[], params: Record<string, unknown> = {}) {
  const task = payload('image', { referenceImages, ...params });
  task.request.kind = 'image_edit';
  return task;
}

function videoPayload(params: Record<string, unknown>) {
  const task = payload('video', { native_duration: 4, ...params });
  task.request.kind = 'image_to_video';
  return task;
}

function localImage() {
  const asset = writeAsset(projectId, fixture.png, 'source.png', 'image/png', { kind: 'upload' }) as { data: { url: string } };
  return asset.data.url;
}

async function finishedJob(taskId: string) {
  const file = path.join(fixture.root, 'settings', 'native-media-jobs', taskId, 'job.json');
  return vi.waitFor(() => {
    const job = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(job.status).not.toBe('running');
    return job;
  }, { timeout: 5000 });
}

it.each(['image', 'video'] as const)('routes %s through the desktop, preserves the native settings and imports only once after disablement', async kind => {
  const image = kind === 'image';
  await setNativeMediaEnabled('doubao', kind, true);
  const { vendor, request } = payload(kind, image ? { native_aspect_ratio: '16:9', native_background: 'transparent' }
    : { native_aspect_ratio: '9:16', native_duration: 4 });
  const parameters = image ? { aspect_ratio: '16:9', background: 'transparent' } : { aspect_ratio: '9:16', duration: 4 };
  const initial = await runTask({ vendor, request });
  expect(initial.status).toBe('queued');
  const job = await finishedJob(initial.id);
  expect(job).toMatchObject({ status: 'success', sessionId: '492', parameterReceipt: parameters });
  expect(JSON.stringify(job)).not.toContain('token=test');
  expect(submitDoubaoMedia).toHaveBeenCalledWith(expect.objectContaining({ kind, model: image ? 'seedream-5.5' : 'seedance-2.0-fast',
    prompt: request.prompt, parameters }));
  expect(runNativeMedia).not.toHaveBeenCalled();
  await setNativeMediaEnabled('doubao', kind, false);
  taskCache.delete(initial.id);
  const query = { ...request.extras, vendor, taskId: initial.id, taskKind: request.kind };
  const result = (await fetchTaskResult(query)).result;
  expect(result.status).toBe('succeeded');
  expect(result.assets).toHaveLength(1);
  const url = result.assets[0].url;
  expect(result.assets[0].type).toBe(kind);
  expect(url).toMatch(/^oxlyc-local:/);
  const file = absolutePathFromLocalAssetUrl(url, projectId)!;
  expect(fs.readFileSync(file)).toEqual(image ? fixture.png : fixture.mp4);
  expect((await fetchTaskResult(query)).result.assets[0].url).toBe(url);
  await expect(fetchTaskResult({ ...query, projectId: 'another' })).rejects.toThrow('不属于');
  await expect(runTask({ vendor, request })).rejects.toThrow('not enabled');
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

const variants = { conversationId: '492', url: 'https://media.byteimg.com/image?raw', fallbackUrl: 'https://media.byteimg.com/image?display' };
const readImage = (signal = new AbortController().signal) => runDoubaoMedia({
  projectId, expectedAccount: 'a'.repeat(64), kind: 'image', model: 'seedream-5.5', prompt: '纸船', signal, parameters: {},
});

it('keeps the original image bytes and downloads the display copy only if the source is unavailable', async () => {
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce(variants).mockResolvedValueOnce(variants);
  expect((await readImage()).bytes).toEqual(fixture.png);
  expect(vi.mocked(hardenedFetch).mock.calls.map(call => call[0])).toEqual([variants.url]);
  vi.mocked(hardenedFetch).mockRejectedValueOnce(new Error('expired'));
  expect((await readImage()).bytes).toEqual(fixture.png);
  expect(vi.mocked(hardenedFetch).mock.calls.map(call => call[0])).toEqual([variants.url, variants.url, variants.fallbackUrl]);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(2);
});

it('validates both URLs and respects cancellation before the backup download', async () => {
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({ ...variants, url: 'file:///bad', fallbackUrl: 'https://example.invalid/image' });
  await expect(readImage()).rejects.toThrow('下载');
  expect(hardenedFetch).not.toHaveBeenCalled();
  const controller = new AbortController();
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce(variants);
  vi.mocked(hardenedFetch).mockImplementationOnce(async () => { controller.abort(); throw new Error('expired'); });
  await expect(readImage(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(hardenedFetch).toHaveBeenCalledTimes(1);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(2);
});

it('binds a verified image to the same project video but never forwards the project ID or a renderer-supplied chat', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  await setNativeMediaEnabled('doubao', 'video', true);
  const turn = { conversationId: '492', runId: '115', localMessageId: 'testing-115' };
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({ conversationId: '492', url: variants.url, turn });
  const image = await runTask(payload('image', { conversationId: '666', previousTurn: { conversationId: '999' } }));
  expect((await finishedJob(image.id)).status).toBe('success');
  const video = await runTask(payload('video', { native_duration: 4, nodeId: 'n1', conversationId: '777' }));
  expect((await finishedJob(video.id)).status).toBe('success');
  const [first, second] = vi.mocked(submitDoubaoMedia).mock.calls.map(call => call[0]);
  expect(first.previousTurn).toBeUndefined();
  expect(second).toMatchObject({ expectedAccount: 'a'.repeat(64), kind: 'video', previousTurn: turn });
  expect(second).not.toHaveProperty('projectId');
  expect(second).not.toHaveProperty('conversationId');
});

it.each([undefined, 'confirmation', 'attention', 'parameters', 'continued'] as const)('keeps a paused observation (%s) recoverable and only resumes the original paid task on request', async doubaoPauseReason => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const turn = { conversationId: '492', runId: '119', localMessageId: 'video-119' };
  const proof = { modelName: 'Seedance 2.0 Fast', controls: { model: 'native_fast', ratio: 'auto', duration: 4 }, attachmentDigest: 'a'.repeat(64) };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(submitDoubaoMedia).mockImplementationOnce(async input => {
    input.onSubmitted?.(turn.conversationId, turn, proof);
    input.onProgress?.('confirmation');
    await gate;
    throw Object.assign(new Error(doubaoPauseReason ? 'PRIVATE_REPLY' : '查询中断，可重新拉取原任务'),
      { code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason });
  });
  const { vendor, request } = payload('video', { native_duration: 4 });
  const task = await runTask({ vendor, request });
  const query = { ...request.extras, vendor, taskId: task.id, taskKind: request.kind };
  const poll = async () => (await fetchTaskResult(query)).result;
  try {
    await vi.waitFor(async () => expect(await poll()).toMatchObject({ status: 'running', raw: { doubaoProgress: 'confirmation' } }));
  } finally { release(); }
  const reason = doubaoPauseReason ? doubaoMediaPauseMessages[doubaoPauseReason] : '查询中断，可重新拉取原任务';
  expect(doubaoMediaPauseReason(reason)).toBe(doubaoPauseReason);
  await vi.waitFor(async () => expect(await poll()).toMatchObject({ status: 'running',
    raw: { doubaoProgress: 'paused', fail_reason: reason } }));
  expect(JSON.stringify((await poll()).raw)).not.toContain('video-119');
  expect(resumeDoubaoMedia).not.toHaveBeenCalled();
  taskCache.delete(task.id);
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    input.onConversationMode?.('chat');
    return { conversationId: '492', url: 'https://media.byteimg.com/video' };
  });
  await Promise.all([1, 2].map(() => fetchTaskResult({ ...query, resumeDoubao: true })));
  expect(await finishedJob(task.id)).toMatchObject({ status: 'success', doubaoConversationMode: 'chat' });
  expect(await poll()).toMatchObject({ status: 'succeeded', assets: [{ type: 'video' }] });
  expect(resumeDoubaoMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ turn, proof, expectedAccount: 'a'.repeat(64) }), expect.anything());
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

const checkpoint = { localMessageId: 'new-reply', replyId: '120', token: 'e'.repeat(64) };
const ack = { ...checkpoint, runId: '121' };
const pauseError = () => Object.assign(new Error('PRIVATE_REPLY'), { code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: 'parameters' });
async function pausedVideo() {
  await setNativeMediaEnabled('doubao', 'video', true);
  vi.mocked(submitDoubaoMedia).mockImplementationOnce(async input => {
    input.onSubmitted?.('492', { conversationId: '492', runId: '119', localMessageId: 'video-119' },
      { modelName: 'Seedance 2.0 Fast', controls: { model: 'native_fast', ratio: 'auto', duration: 4 }, attachmentDigest: 'a'.repeat(64) });
    throw pauseError();
  });
  const { vendor, request } = payload('video', { native_duration: 4 });
  const { id: taskId } = await runTask({ vendor, request });
  const target = { taskId, projectId, nodeId: 'n1' };
  const file = path.join(fixture.root, 'settings', 'native-media-jobs', taskId, 'job.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  await vi.waitFor(() => expect(read()).toMatchObject({ nodeId: 'n1', status: 'running',
    doubaoProgress: 'paused', error: doubaoMediaPauseMessages.parameters }));
  const scope = doubaoConfirmationGrantKey(target.nodeId, taskId);
  const grant = () => mintSpendGrant({ nodeIds: [scope], maxAttemptsPerNode: 1 });
  const query = { ...target, vendor, taskKind: request.kind, modelKey: request.extras.modelKey };
  return { target, scope, file, read, grant, query };
}

it('persists a dispatch before its first ACK and can recover only the original message', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const turn = { conversationId: '492', runId: '', localMessageId: 'video-119' };
  const proof = { modelName: 'Seedance 2.0 Fast', controls: { model: 'native_fast' }, attachmentDigest: 'a'.repeat(64), messageDigest: 'b'.repeat(64) };
  vi.mocked(submitDoubaoMedia).mockImplementationOnce(async input => {
    input.onDispatch!(turn, proof);
    throw pauseError();
  });
  const { vendor, request } = payload('video', { native_duration: 4 });
  const { id: taskId } = await runTask({ vendor, request });
  const target = { projectId, taskId, nodeId: 'n1' };
  const query = { ...target, vendor, taskKind: request.kind, modelKey: request.extras.modelKey, resumeDoubao: true };
  const read = () => jsonFile.readJsonFile(path.join(fixture.root, 'settings', 'native-media-jobs', taskId, 'job.json'));
  await vi.waitFor(() => expect(read()).toMatchObject({ doubaoProgress: 'paused', doubaoReceipt: { turn, proof } }));
  await expect(reviewDoubaoVideo(target)).rejects.toThrow('无需确认');
  expect(reviewDoubaoMedia).not.toHaveBeenCalled();
  const accepted = { ...turn, runId: '119' };
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    expect(input.confirmationToken).toBeUndefined();
    expect(() => input.onRecovered!({ ...accepted, localMessageId: 'wrong' })).toThrow('不匹配');
    input.onRecovered!(accepted);
    throw pauseError();
  });
  taskCache.delete(taskId);
  await fetchTaskResult(query);
  await vi.waitFor(() => expect(read()).toMatchObject({ sessionId: '492', doubaoProgress: 'paused', doubaoReceipt: { turn: accepted, proof } }));
  expect(resumeDoubaoMedia).toHaveBeenCalledOnce();
  expect(submitDoubaoMedia).toHaveBeenCalledOnce();
});

it.each(['image', 'video'] as const)('restores a missing %s asset from its own verified bytes only once', async kind => {
  await setNativeMediaEnabled('doubao', kind, true);
  const task = payload(kind, kind === 'video' ? { native_duration: 4 } : {});
  const { id } = await runTask(task);
  const job = await finishedJob(id);
  const query = { ...task.request.extras, taskId: id, vendor: task.vendor, taskKind: task.request.kind, resumeDoubao: true };
  const first = (await fetchTaskResult(query)).result;
  const original = absolutePathFromLocalAssetUrl(first.assets[0].url, projectId)!;
  fs.renameSync(original, original + '.moved');
  await setNativeMediaEnabled('doubao', kind, false);
  taskCache.delete(id);
  const [restored, duplicate] = await Promise.all([fetchTaskResult(query), fetchTaskResult(query)]);
  expect(restored.result.status).toBe('succeeded');
  expect(duplicate.result.assets).toEqual(restored.result.assets);
  const recovered = absolutePathFromLocalAssetUrl(restored.result.assets[0].url, projectId)!;
  expect(fs.readFileSync(recovered)).toEqual(kind === 'image' ? fixture.png : fixture.mp4);
  fs.renameSync(recovered, recovered + '.moved-again');
  fs.appendFileSync(job.files[0], 'modified');
  taskCache.delete(id);
  await expect(fetchTaskResult(query)).rejects.toThrow(/已改变/);
  expect(submitDoubaoMedia).toHaveBeenCalledOnce();
  expect(resumeDoubaoMedia).not.toHaveBeenCalled();
  expect(hardenedFetch).toHaveBeenCalledOnce();
});

it('retains downloaded video across a failed probe and rechecks it locally without a second observation', async () => {
  const { read, query } = await pausedVideo();
  vi.mocked(resumeDoubaoMedia).mockResolvedValueOnce({ conversationId: '492', url: 'https://media.byteimg.com/video' });
  vi.mocked(probeMediaMetadata).mockRejectedValueOnce(new Error('busy'));
  await fetchTaskResult({ ...query, resumeDoubao: true });
  await vi.waitFor(() => expect(read()).toMatchObject({ status: 'running', doubaoProgress: 'paused', error: expect.stringContaining('重新拉取'),
    doubaoReceipt: { turn: { runId: '119' } } }), { timeout: 2000 });
  taskCache.delete(query.taskId);
  expect((await fetchTaskResult(query)).result).toMatchObject({ status: 'running', assets: [] });
  expect(probeMediaMetadata).toHaveBeenCalledOnce();
  const result = (await fetchTaskResult({ ...query, resumeDoubao: true })).result;
  expect(result).toMatchObject({ status: 'succeeded', assets: [{ type: 'video' }] });
  expect(probeMediaMetadata).toHaveBeenCalledTimes(2);
  expect(resumeDoubaoMedia).toHaveBeenCalledOnce();
  expect(submitDoubaoMedia).toHaveBeenCalledOnce();
  expect(hardenedFetch).toHaveBeenCalledOnce();
});

it('keeps the accepted receipt after a local write denial and ignores partial files', async () => {
  const { read, query } = await pausedVideo();
  const response = { conversationId: '492', url: 'https://media.byteimg.com/video' };
  vi.mocked(resumeDoubaoMedia).mockResolvedValueOnce(response).mockResolvedValueOnce(response);
  const blocked = vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async file => {
    fs.writeFileSync(String(file), Buffer.concat([fixture.mp4, Buffer.from('partial')]));
    throw Object.assign(new Error('locked'), { code: 'EPERM' });
  });
  try {
    await fetchTaskResult({ ...query, resumeDoubao: true });
    await vi.waitFor(() => expect(read()).toMatchObject({ doubaoProgress: 'paused', doubaoReceipt: { turn: { runId: '119' } },
      error: expect.stringContaining('重新拉取') }));
  } finally { blocked.mockRestore(); }
  await fetchTaskResult({ ...query, resumeDoubao: true });
  await finishedJob(query.taskId);
  const { result } = await fetchTaskResult(query);
  expect(fs.readFileSync(absolutePathFromLocalAssetUrl(result.assets[0].url, projectId)!)).toEqual(fixture.mp4);
  expect(submitDoubaoMedia).toHaveBeenCalledOnce();
  expect(resumeDoubaoMedia).toHaveBeenCalledTimes(2);
});

it.each([false, true])('avoids an interrupted fixed-name download (tool receipt %s) and observes only the original turn', async verified => {
  const { read, file, query } = await pausedVideo();
  const pending = read();
  const stale = path.join(pending.workDir, 'doubao.mp4');
  fs.writeFileSync(stale, 'unverified');
  jsonFile.writeJsonFileAtomic(file, { ...pending, doubaoProgress: 'retrieving', error: '',
    ...(verified ? { toolNames: [query.vendor], parameterReceipt: pending.parameters } : {}) });
  vi.mocked(resumeDoubaoMedia).mockResolvedValueOnce({ conversationId: '492', url: 'https://media.byteimg.com/video' });
  taskCache.delete(query.taskId);
  await fetchTaskResult({ ...query, resumeDoubao: true });
  await vi.waitFor(async () => expect((await fetchTaskResult(query)).result.status).toBe('succeeded'), { timeout: 2000 });
  expect(fs.readFileSync(stale, 'utf8')).toBe('unverified');
  expect(submitDoubaoMedia).toHaveBeenCalledOnce();
  expect(resumeDoubaoMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ turn: pending.doubaoReceipt.turn }), expect.anything());
});

it('checks a single reviewed confirmation against its task grant and checkpoints before dispatch and on ACK', async () => {
  const { target, read, scope, grant, query } = await pausedVideo();
  const { token } = await reviewDoubaoVideo(target);
  expect(reviewDoubaoMedia).toHaveBeenCalledExactlyOnceWith(read().doubaoReceipt, expect.anything());
  expect(JSON.stringify(read())).not.toContain('PRIVATE');
  expect(resumeDoubaoMedia).not.toHaveBeenCalled();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    input.onConfirmation!(checkpoint);
    expect(read().doubaoReceipt.confirmation).toEqual(checkpoint);
    input.onConfirmation!(ack);
    await gate;
    return { conversationId: '492', url: 'https://media.byteimg.com/video' };
  });
  const grants = [grant(), grant()];
  try {
    const attempts = await Promise.allSettled(grants.map(grantId => confirmDoubaoVideo({ ...target, token, grantId })));
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const grantId = grants[attempts.findIndex(attempt => attempt.status === 'fulfilled')];
    expect(() => assertAndConsumeSpendGrant(grantId, scope)).toThrow();
    await vi.waitFor(() => expect(read().doubaoReceipt.confirmation).toEqual(ack));
    expect(resumeDoubaoMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ confirmationToken: token }), expect.anything());
    expect(JSON.stringify(read())).not.toContain(grantId);
    const { result } = await fetchTaskResult({ ...query, resumeDoubao: true });
    expect(JSON.stringify(result.raw)).not.toContain(checkpoint.localMessageId);
    expect(resumeDoubaoMedia).toHaveBeenCalledTimes(1);
  } finally { release(); }
  expect((await finishedJob(target.taskId)).doubaoReceipt).toBeUndefined();
  expect((await fetchTaskResult(query)).result).toMatchObject({ status: 'succeeded', assets: [{ type: 'video' }] });
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('rejects unreviewed, stale, wrong owner, wrong grant, disabled and non-parameter confirmation requests', async () => {
  const { target, grant, file, read } = await pausedVideo();
  const input = { ...target, token: checkpoint.token, grantId: grant() };
  await expect(confirmDoubaoVideo(input)).rejects.toThrow('核对');
  await expect(reviewDoubaoVideo({ ...target, projectId: 'wrong' })).rejects.toThrow('不一致');
  await expect(reviewDoubaoVideo({ ...target, nodeId: 'wrong' })).rejects.toThrow('不一致');
  expect(reviewDoubaoMedia).not.toHaveBeenCalled();
  await reviewDoubaoVideo(target);
  await expect(confirmDoubaoVideo({ ...input, token: 'd'.repeat(64) })).rejects.toThrow('核对');
  for (const key of ['n1', doubaoConfirmationGrantKey('n1', 'another-task')]) {
    await expect(confirmDoubaoVideo({ ...input, grantId: mintSpendGrant({ nodeIds: [key] }) })).rejects.toThrow('授权');
  }
  const job = read();
  jsonFile.writeJsonFileAtomic(file, { ...job, doubaoReceipt: { ...job.doubaoReceipt, expectedAccount: 'b'.repeat(64) } });
  await expect(confirmDoubaoVideo(input)).rejects.toThrow('账号');
  for (const error of [doubaoMediaPauseMessages.continued, doubaoMediaPauseMessages.confirmation, doubaoMediaPauseMessages.attention]) {
    jsonFile.writeJsonFileAtomic(file, { ...job, error });
    await expect(confirmDoubaoVideo(input)).rejects.toThrow('无需确认');
  }
  jsonFile.writeJsonFileAtomic(file, job);
  await setNativeMediaEnabled('doubao', 'video', false);
  await expect(confirmDoubaoVideo(input)).rejects.toThrow('启用');
  expect(resumeDoubaoMedia).not.toHaveBeenCalled();
  expect(read()).toEqual(job);
});

it('recovers a lost ACK and subsequent messages by lookup only, never offering a second confirmation', async () => {
  const { target, read, file, grant, query } = await pausedVideo();
  const { token } = await reviewDoubaoVideo(target);
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    input.onConfirmation!(checkpoint);
    throw pauseError();
  }).mockImplementationOnce(async input => {
    input.onConfirmation!(ack);
    throw pauseError();
  }).mockResolvedValueOnce({ conversationId: '492', url: 'https://media.byteimg.com/video' });
  await confirmDoubaoVideo({ ...target, token, grantId: grant() });
  await vi.waitFor(() => expect(read()).toMatchObject({ error: doubaoMediaPauseMessages.uncertain,
    doubaoReceipt: { confirmation: checkpoint } }));
  taskCache.delete(target.taskId);
  jsonFile.writeJsonFileAtomic(file, { ...read(), doubaoProgress: 'checking', error: '' });
  expect((await fetchTaskResult(query)).result.raw).toMatchObject({ fail_reason: doubaoMediaPauseMessages.uncertain });
  await fetchTaskResult({ ...query, resumeDoubao: true });
  await vi.waitFor(() => expect(read()).toMatchObject({ error: doubaoMediaPauseMessages.sent, doubaoReceipt: { confirmation: ack } }));
  await expect(reviewDoubaoVideo(target)).rejects.toThrow();
  await expect(confirmDoubaoVideo({ ...target, token, grantId: grant() })).rejects.toThrow();
  await setNativeMediaEnabled('doubao', 'video', false);
  await fetchTaskResult({ ...query, resumeDoubao: true });
  expect(await finishedJob(target.taskId)).toMatchObject({ status: 'success' });
  const calls = vi.mocked(resumeDoubaoMedia).mock.calls.map(([input]) => input);
  expect(calls.map(c => c.confirmationToken)).toEqual([token, undefined, undefined]);
  expect(calls.map(c => c.confirmation)).toEqual([undefined, checkpoint, ack]);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('adopts a legacy receipt only from the latest saved video run on the matching project node', async () => {
  const { target, grant, read, file, query } = await pausedVideo();
  jsonFile.writeJsonFileAtomic(file, { ...read(), nodeId: undefined });
  await expect(reviewDoubaoVideo(target)).rejects.toThrow('不一致');
  const saved = { nodes: [{ id: target.nodeId, kind: 'video', runs: [{ taskId: query.taskId, query }] }] };
  saveProject(projectId, { payload: { generationCanvases: [{ id: 'test', snapshot: saved }] } });
  const { token } = await reviewDoubaoVideo(target);
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async () => { throw new Error('核对中断'); });
  await confirmDoubaoVideo({ ...target, token, grantId: grant() });
  await vi.waitFor(() => expect(read()).toMatchObject({ status: 'running', nodeId: target.nodeId,
    doubaoProgress: 'paused', error: '核对中断' }));
  expect(read().doubaoReceipt.confirmation).toBeUndefined();
});

it('fails closed when the pre-dispatch checkpoint cannot be saved', async () => {
  const { target, grant, read } = await pausedVideo();
  const { token } = await reviewDoubaoVideo(target);
  const send = vi.fn();
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    const write = vi.spyOn(jsonFile, 'writeJsonFileAtomic').mockImplementationOnce(() => { throw new Error('磁盘不可用'); });
    try { input.onConfirmation!(checkpoint); } finally { write.mockRestore(); }
    send();
    throw pauseError();
  });
  await confirmDoubaoVideo({ ...target, token, grantId: grant() });
  await vi.waitFor(() => expect(read()).toMatchObject({ status: 'running', doubaoProgress: 'paused', error: '磁盘不可用' }));
  expect(send).not.toHaveBeenCalled();
  expect(read().doubaoReceipt.confirmation).toBeUndefined();
});

it('does not promote a read-only recovery to a confirmation, including when a click races with it', async () => {
  const { target, grant, query, read } = await pausedVideo();
  const { token } = await reviewDoubaoVideo(target);
  const blocked = vi.fn();
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    try { input.onConfirmation!(checkpoint); } catch { blocked(); }
    throw pauseError();
  });
  const status = await mediaService.getNativeMediaStatus('doubao');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const probe = vi.spyOn(mediaService, 'getNativeMediaStatus').mockImplementationOnce(async () => { await gate; return status; });
  const confirmation = confirmDoubaoVideo({ ...target, token, grantId: grant() });
  try {
    await fetchTaskResult({ ...query, resumeDoubao: true, confirmationToken: token });
    await vi.waitFor(() => expect(read().error).toBe(doubaoMediaPauseMessages.parameters));
  } finally {
    probe.mockRestore();
    release();
  }
  await expect(confirmation).rejects.toThrow('变化');
  expect(blocked).toHaveBeenCalledOnce();
  expect(resumeDoubaoMedia).toHaveBeenCalledTimes(1);
  expect(vi.mocked(resumeDoubaoMedia).mock.calls[0][0].confirmationToken).toBeUndefined();
  expect(read().doubaoReceipt.confirmation).toBeUndefined();
});

it('preserves formatted video prompts at desktop dispatch and rejects whitespace alone', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const task = payload('video', { native_duration: 4 });
  task.request.prompt = '  镜头一\n\t  原地  行走 ，\n\n停下。\n';
  const submitted = await runTask(task);
  expect((await finishedJob(submitted.id)).status).toBe('success');
  expect(vi.mocked(submitDoubaoMedia).mock.calls[0][0].prompt).toBe(task.request.prompt);
  const empty = payload('video', { native_duration: 4 });
  empty.request.prompt = ' \n\t ';
  await expect(runTask(empty)).rejects.toThrow('请输入生成描述');
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('continues the accepted video turn after rendering fails, across video and image nodes', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  await setNativeMediaEnabled('doubao', 'image', true);
  const failed = { conversationId: '492', runId: '115', localMessageId: 'video-115' };
  const finished = { ...failed, runId: '116', localMessageId: 'video-116' };
  const submit = vi.mocked(submitDoubaoMedia);
  submit.mockImplementationOnce(async input => {
    input.onSubmitted?.(failed.conversationId, failed);
    input.onConversationMode?.('work');
    throw new Error('需要确认');
  });
  const first = await runTask(payload('video', { native_duration: 4, native_resolution: '720p' }));
  expect(await finishedJob(first.id)).toMatchObject({ status: 'fail', sessionId: '492', doubaoConversationMode: 'work' });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0].parameters).toMatchObject({ preferred_resolution: '720p' });
  submit.mockResolvedValueOnce({ conversationId: '492', url: 'https://media.byteimg.com/video', turn: finished });
  const second = await runTask(payload('video', { native_duration: 4, modelKey: 'doubao-native-video/seedance-2.0-mini' }));
  expect((await finishedJob(second.id)).status).toBe('success');
  expect(submit.mock.calls[1][0].previousTurn).toEqual(failed);
  const third = await runTask(payload('image'));
  expect((await finishedJob(third.id)).status).toBe('success');
  expect(submit.mock.calls[2][0].previousTurn).toEqual(finished);
  expect(submit).toHaveBeenCalledTimes(3);
});

it('refuses an unapproved request, unsupported reference media and stale parameters before submitting', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  await expect(runTask(payload('image', { grantId: '' }))).rejects.toThrow('授权令牌');
  for (const extras of [{ firstFrameUrl: 'https://example.invalid/ref.png' }, { referenceImages: ['file:///ref.png'] },
    { referenceAudioUrls: ['oxlyc-local://asset/p/audio.mp3'] }])
    await expect(runTask(payload('image', extras))).rejects.toThrow('参考素材');
  await expect(runTask(payload('image', { native_background: 'invalid' }))).rejects.toThrow('背景');
  await expect(runTask(payload('image', { native_duration: 15 }))).rejects.toThrow('不支持参数');
  await setNativeMediaEnabled('doubao', 'video', true);
  await expect(runTask(payload('video', { referenceImages: ['https://example.invalid/ref.png'] }))).rejects.toThrow('参考素材');
  for (const native_duration of [3, 4.5, 5, 16])
    await expect(runTask(payload('video', { native_duration }))).rejects.toThrow('时长');
  expect(submitDoubaoMedia).not.toHaveBeenCalled();
  expect(runNativeMedia).not.toHaveBeenCalled();
});

it('continues after the canvas confirmation of a video with the accepted confirmation turn', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  const { target, grant } = await pausedVideo();
  const { token } = await reviewDoubaoVideo(target);
  vi.mocked(resumeDoubaoMedia).mockImplementationOnce(async input => {
    input.onConfirmation!(checkpoint);
    input.onConfirmation!(ack);
    return { conversationId: '492', url: 'https://media.byteimg.com/video' };
  });
  await confirmDoubaoVideo({ ...target, token, grantId: grant() });
  expect((await finishedJob(target.taskId)).status).toBe('success');
  const next = await runTask(editPayload([localImage()]));
  expect((await finishedJob(next.id)).status).toBe('success');
  expect(vi.mocked(submitDoubaoMedia).mock.calls.at(-1)?.[0].previousTurn).toEqual({
    conversationId: '492', runId: ack.runId, localMessageId: ack.localMessageId,
  });
});

it('uses one project chat across plain images, changing and reordered edits, and videos with and without references', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  await setNativeMediaEnabled('doubao', 'video', true);
  const a = localImage();
  const copy = 'data:image/png;base64,' + fixture.png.toString('base64');
  const b = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
  const submit = vi.mocked(submitDoubaoMedia);
  const requests = [payload('image'), editPayload([a]), editPayload([b]), editPayload([a, b]), editPayload([b, a]),
    payload('video', { native_duration: 4 }), videoPayload({ referenceImages: [a] }), editPayload([copy]), payload('image')];
  const turns = requests.map((_, i) => ({ conversationId: '201', runId: String(40 + i), localMessageId: 'edit-' + i }));
  for (const [i, request] of requests.entries()) {
    submit.mockImplementationOnce(async input => {
      input.onSubmitted?.(turns[i].conversationId, turns[i]);
      return { conversationId: turns[i].conversationId, url: 'https://media.byteimg.com/' + input.kind + '?test' };
    });
    const result = await runTask(request);
    expect((await finishedJob(result.id)).status).toBe('success');
  }
  expect(submit.mock.calls.map(([input]) => input.previousTurn)).toEqual([undefined, ...turns.slice(0, -1)]);
  expect(fs.readdirSync(path.join(fixture.root, 'settings', 'doubao-media', 'conversations'))).toHaveLength(1);
});

it('sends ordered image edits with the selected Seedream version and no local paths, then recovers without resubmission', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  const local = localImage();
  const webp = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
  const inline = 'data:image/webp;base64,' + webp;
  const { vendor, request } = editPayload([local, inline], {
    modelKey: 'doubao-native-image/seedream-4.5', native_aspect_ratio: '16:9',
    referenceImageUrls: [local], archetypeInput: { reference_images: [inline, local] },
  });
  const initial = await runTask({ vendor, request });
  const job = await finishedJob(initial.id);
  expect(job).toMatchObject({ status: 'success', model: 'seedream-4.5', parameterReceipt: { aspect_ratio: '16:9' } });
  const sent = vi.mocked(submitDoubaoMedia).mock.calls[0][0];
  expect(sent.model).toBe('seedream-4.5');
  expect(sent.parameters).toEqual({ aspect_ratio: '16:9' });
  expect(sent.referenceImages).toEqual([
    { mimeType: 'image/webp', base64: webp, sha256: createHash('sha256').update(webp, 'base64').digest('hex') },
    { mimeType: 'image/png', base64: fixture.png.toString('base64'), sha256: createHash('sha256').update(fixture.png).digest('hex') },
  ]);
  expect(JSON.stringify(sent)).not.toContain(local);
  expect(JSON.stringify(job)).not.toContain(webp);
  expect(job.references).toEqual([]);
  await setNativeMediaEnabled('doubao', 'image', false);
  taskCache.delete(initial.id);
  const { result } = await fetchTaskResult({ ...request.extras, vendor, taskId: initial.id, taskKind: 'image_edit' });
  expect(result.status).toBe('succeeded');
  expect(result.assets).toHaveLength(1);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('submits all ordered image references with video controls, then recovers the paid clip once offline', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const local = localImage();
  const webp = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
  const inline = 'data:image/webp;base64,' + webp;
  const { vendor, request } = videoPayload({ referenceImages: [local, inline], native_aspect_ratio: '9:16',
    firstFrameUrl: inline, archetypeInput: { reference_images: [inline, local] } });
  const initial = await runTask({ vendor, request });
  const job = await finishedJob(initial.id);
  expect(job).toMatchObject({ status: 'success', references: [], parameterReceipt: { aspect_ratio: '9:16', duration: 4 } });
  const sent = vi.mocked(submitDoubaoMedia).mock.calls[0][0];
  expect(sent).toMatchObject({ kind: 'video', model: 'seedance-2.0-fast' });
  expect(sent.referenceImages?.[0]).toEqual({ mimeType: 'image/webp', base64: webp,
    sha256: createHash('sha256').update(webp, 'base64').digest('hex') });
  await expect(sent.referenceImages![1].readBase64!()).resolves.toBe(fixture.png.toString('base64'));
  expect(JSON.stringify(sent)).not.toContain(local);
  expect(JSON.stringify(job)).not.toContain(webp);
  await setNativeMediaEnabled('doubao', 'video', false);
  taskCache.delete(initial.id);
  const query = { ...request.extras, vendor, taskId: initial.id, taskKind: request.kind };
  const { result } = await fetchTaskResult(query);
  expect(result).toMatchObject({ status: 'succeeded', kind: 'image_to_video', assets: [{ type: 'video' }] });
  expect((await fetchTaskResult(query)).result.assets).toEqual(result.assets);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('verifies the local clips before submitting a mixed 2.5 task and detects changed files on lazy read', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const video = (writeAsset(projectId, fixture.mp4, 'clip.mp4', 'video/mp4', { kind: 'upload' }) as { data: { url: string } }).data.url;
  const music = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(128)]);
  const audio = (writeAsset(projectId, music, 'voice.mp3', 'audio/mpeg', { kind: 'upload' }) as { data: { url: string } }).data.url;
  const modelKey = 'doubao-native-video/seedance-2.5';
  vi.mocked(probeMediaMetadata)
    .mockResolvedValueOnce({ kind: 'video', width: 1280, height: 720, hasAudio: true, durationSeconds: 5 })
    .mockResolvedValueOnce({ kind: 'audio', hasAudio: true, formatName: 'mp3', durationSeconds: 7 });
  const task = await runTask(videoPayload({ modelKey, referenceImages: [localImage()], referenceVideoUrls: [video], referenceAudioUrls: [audio] }));
  expect((await finishedJob(task.id)).status).toBe('success');
  const sent = vi.mocked(submitDoubaoMedia).mock.calls[0][0];
  expect(sent).toMatchObject({ model: 'seedance-2.5', referenceVideos: [{ mimeType: 'video/mp4', durationSeconds: 5 }],
    referenceAudios: [{ mimeType: 'audio/mpeg', durationSeconds: 7 }] });
  await expect(sent.referenceVideos![0].readBase64!()).resolves.toBe(fixture.mp4.toString('base64'));
  await expect(sent.referenceAudios![0].readBase64!()).resolves.toBe(music.toString('base64'));
  fs.writeFileSync(absolutePathFromLocalAssetUrl(video, projectId)!, Buffer.alloc(fixture.mp4.length));
  await expect(sent.referenceVideos![0].readBase64!()).rejects.toThrow('已改变');
  expect(JSON.stringify(sent)).not.toContain(video);
  expect(JSON.stringify(sent)).not.toContain(audio);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('rejects invalid and unsupported video inputs before any upload or model call', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const local = localImage();
  const video = (writeAsset(projectId, fixture.mp4, 'clip.mp4', 'video/mp4', { kind: 'upload' }) as { data: { url: string } }).data.url;
  const overflow = Array.from({ length: 11 }, (_, i) => 'https://example.invalid/image?index=' + i);
  await expect(runTask(videoPayload({ referenceImages: overflow }))).rejects.toThrow('最多支持 10 张');
  await expect(runTask(videoPayload({ referenceImages: [local], lastFrameUrl: local }))).rejects.toThrow('尾帧');
  await expect(runTask(videoPayload({ referenceImages: [local], firstFrameUrl: overflow[0] }))).rejects.toThrow('首帧');
  await expect(runTask(videoPayload({ referenceImages: [local, overflow[0]], firstFrameUrl: overflow[0] }))).rejects.toThrow('首帧');
  await expect(runTask(videoPayload({ referenceImages: [local], firstFrameUrl: local, imageUrl: overflow[0] }))).rejects.toThrow('参考素材与当前选择不一致');
  await expect(runTask(videoPayload({ referenceImages: [local], referenceAudioUrls: [local] }))).rejects.toThrow('不支持参考音频');
  await expect(runTask(videoPayload({ referenceImages: [local], referenceVideoUrls: ['file:///bad.mp4'] }))).rejects.toThrow('导入当前项目');
  vi.mocked(probeMediaMetadata).mockResolvedValueOnce({ kind: 'video', width: 16, height: 9, hasAudio: true, durationSeconds: 16 });
  await expect(runTask(videoPayload({ referenceVideoUrls: [video] }))).rejects.toThrow('不能超过 15 秒');
  await expect(runTask(videoPayload({ referenceImages: [local], grantId: '' }))).rejects.toThrow('授权令牌');
  expect(submitDoubaoMedia).not.toHaveBeenCalled();
  expect(hardenedFetch).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['Fast', 'Mini'])('pins the %s desktop option and restores only confirmed video model reports', async version => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const name = 'Seedance 2.0 ' + version;
  const model = 'seedance-2.0-' + version.toLowerCase();
  const modelKey = 'doubao-native-video/' + model;
  const key = version === 'Fast' ? 'video-key' : 'mini-key';
  if (version === 'Mini') vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({
    conversationId: '492', url: 'https://media.byteimg.com/video', actualModel: name,
  });
  const task = payload('video', { modelKey, native_duration: 4 });
  const submitted = await runTask(task);
  const job = await finishedJob(submitted.id);
  expect(job).toMatchObject({ status: 'success', model, requestedModelName: name });
  expect(JSON.stringify(job)).not.toContain(key);
  expect(submitDoubaoMedia).toHaveBeenCalledWith(expect.objectContaining({ model }));
  taskCache.delete(submitted.id);
  const { result } = await fetchTaskResult({ ...task.request.extras, vendor: task.vendor, taskId: submitted.id, taskKind: task.request.kind });
  expect(result.provenance).toMatchObject({ modelKey, params: { requestedModelName: name } });
  expect(result.provenance?.modelVersion).toBe(version === 'Mini' ? name : undefined);
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('keeps a verified video with a different platform report without resubmitting or rewriting its recipe', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({
    conversationId: '492', url: 'https://media.byteimg.com/video', actualModel: 'Seedance 2.0',
  });
  const modelKey = 'doubao-native-video/seedance-2.0-fast';
  const task = payload('video', { modelKey, native_duration: 4 });
  const submitted = await runTask(task);
  expect(await finishedJob(submitted.id)).toMatchObject({ status: 'success', model: 'seedance-2.0-fast' });
  const { result } = await fetchTaskResult({ ...task.request.extras, vendor: task.vendor, taskId: submitted.id, taskKind: task.request.kind });
  expect(result.provenance).toMatchObject({ modelKey: 'doubao-native-video/seedance-2.0', modelVersion: 'Seedance 2.0',
    params: { requestedModelKey: modelKey, requestedModelName: 'Seedance 2.0 Fast' } });
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('preserves a paid image and its reference warning through offline re-import without submitting again', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({ ...variants, referenceMismatch: true });
  const task = editPayload([localImage()]);
  const initial = await runTask(task);
  expect(await finishedJob(initial.id)).toMatchObject({ status: 'success', doubaoDownload: { referenceMismatch: true } });
  taskCache.delete(initial.id);
  const { result } = await fetchTaskResult({ ...task.request.extras, vendor: task.vendor, taskId: initial.id, taskKind: 'image_edit' });
  expect(result.status).toBe('succeeded');
  expect(result.assets).toHaveLength(1);
  expect(result.provenance?.params?.referenceMismatch).toBe(true);
  expect(submitDoubaoMedia).toHaveBeenCalledOnce();
});

it('imports a verified rerouted edit under the billed model while retaining the requested version', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({
    conversationId: '492', url: 'https://media.byteimg.com/image?fixture=edit', actualModel: 'Seedream 5.5',
  });
  const modelKey = 'doubao-native-image/seedream-4.5';
  const task = editPayload([localImage()], { modelKey, native_aspect_ratio: '16:9' });
  const initial = await runTask(task);
  expect(await finishedJob(initial.id)).toMatchObject({ status: 'success', model: 'seedream-4.5', actualModel: 'Seedream 5.5' });
  const { result } = await fetchTaskResult({ ...task.request.extras, vendor: task.vendor, taskId: initial.id, taskKind: 'image_edit' });
  expect(result.provenance).toMatchObject({ modelKey: 'doubao-native-image/seedream-5.5',
    modelVersion: 'Seedream 5.5', params: { requestedModelKey: modelKey } });
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});

it('supports six reference images and rejects overflow before downloading any of them', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  const urls = Array.from({ length: 6 }, (_, i) => 'https://example.invalid/image?index=' + i);
  await expect(runTask(editPayload([...urls, 'https://example.invalid/image?index=6']))).rejects.toThrow('最多支持 6 张');
  expect(hardenedFetch).not.toHaveBeenCalled();
  const task = await runTask(editPayload(urls));
  expect((await finishedJob(task.id)).status).toBe('success');
  expect(vi.mocked(submitDoubaoMedia).mock.calls[0][0].referenceImages).toHaveLength(6);
  expect(vi.mocked(hardenedFetch).mock.calls.slice(0, 6).map(row => row[0])).toEqual(urls);
  expect(fetch).not.toHaveBeenCalled();
});

it('never submits an incomplete edit, untrusted local path, unsupported setting or newly locked model', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  const local = localImage();
  const old = { modelKey: 'doubao-native-image/seedream-4.5' };
  await expect(runTask(editPayload([]))).rejects.toThrow('缺少参考图');
  const broken = Buffer.concat([fixture.png.subarray(0, 8), Buffer.alloc(64)]);
  await expect(runTask(editPayload([local, 'data:image/png;base64,' + broken.toString('base64')]))).rejects.toThrow('PNG');
  await expect(runTask(editPayload([local, 'data:image/png;base64,' + fixture.mp4.toString('base64')]))).rejects.toThrow('PNG');
  await expect(runTask(editPayload([local, 'file:///private.png']))).rejects.toThrow('参考图无法读取');
  await expect(runTask(editPayload([local.replace(encodeURIComponent(projectId), 'other')]))).rejects.toThrow('参考图无法读取');
  await expect(runTask(editPayload([local], { referenceVideoUrls: [local] }))).rejects.toThrow('参考素材');
  await expect(runTask(editPayload([local], { ...old, native_background: 'transparent' }))).rejects.toThrow('不支持参数');
  fixture.lock45 = true;
  await expect(runTask(editPayload([local], old))).rejects.toThrow('该媒体模型已不可用');
  fs.truncateSync(absolutePathFromLocalAssetUrl(local, projectId)!, 20 * 1024 * 1024 + 1);
  await expect(runTask(editPayload([local]))).rejects.toThrow('20 MB');
  expect(submitDoubaoMedia).not.toHaveBeenCalled();
  expect(hardenedFetch).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('refuses to generate or recover a task if the catalog would submit again instead of querying', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  const { vendor, request } = payload('image');
  const mapping = findTaskMapping(vendor, 'text_to_image', request.extras.modelKey)!;
  upsertModelCatalogMapping({ ...mapping, query: mapping.create });
  await expect(runTask({ vendor, request })).rejects.toThrow('刷新媒体能力');
  const recovery = await fetchTaskResult({ ...request.extras, vendor, taskId: 'media-00000000-0000-0000-0000-000000000000', taskKind: request.kind });
  expect(recovery.result.status).toBe('failed');
  expect(submitDoubaoMedia).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('uses the bundled WebP decoder for validation and keeps the original bytes', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
  vi.mocked(hardenedFetch).mockResolvedValueOnce({ bytes: webp, truncated: false, contentType: 'image/webp', status: 200, finalUrl: 'https://media.byteimg.com/image' });
  const task = await runTask(payload('image', { native_aspect_ratio: '1:1' }));
  expect(await finishedJob(task.id)).toMatchObject({ status: 'success', parameterReceipt: { background: 'keep' } });
  const { result } = await fetchTaskResult({ taskId: task.id });
  const file = absolutePathFromLocalAssetUrl(result.assets[0].url, projectId)!;
  expect(file).toMatch(/\.webp$/);
  expect(fs.readFileSync(file)).toEqual(webp);
});

const portrait = { requestedAspectRatio: '16:9', actualAspectRatio: '9:16', actualWidth: 1152, actualHeight: 2047 };

it.each(['new', 'legacy'])('retains the paid %s portrait, exposes its real dimensions and never resubmits', async mode => {
  await setNativeMediaEnabled('doubao', 'image', true);
  fixture.width = 1152;
  fixture.height = 2047;
  const task = payload('image', { native_aspect_ratio: '16:9' });
  const { id } = await runTask(task);
  const job = await finishedJob(id);
  expect(job).toMatchObject({ status: 'success', parameterFailure: false, aspectMismatch: portrait });
  if (mode === 'legacy') {
    fs.writeFileSync(path.join(job.workDir, 'job.json'), JSON.stringify({ ...job, status: 'fail', parameterFailure: true,
      aspectMismatch: undefined, error: '原生输出为 1152x2047，与所选画幅 16:9 不一致；已保留原始结果，请勿重复提交。' }));
    taskCache.delete(id);
  }
  const query = { taskId: id, taskKind: task.request.kind, vendor: task.vendor, modelKey: task.request.extras.modelKey, projectId, nodeId: 'n1' };
  const [{ result }, duplicate] = await Promise.all([fetchTaskResult(query), fetchTaskResult(query)]);
  expect(result.status).toBe('succeeded');
  expect(result.provenance?.params).toMatchObject(portrait);
  expect(result.assets[0]).toMatchObject({ width: 1152, height: 2047 });
  expect(duplicate.result.assets).toEqual(result.assets);
  expect(fs.readFileSync(absolutePathFromLocalAssetUrl(result.assets[0].url, projectId)!)).toEqual(fixture.png);
  expect(await finishedJob(id)).toMatchObject({ status: 'success', parameterFailure: false, error: '', aspectMismatch: portrait });
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
  expect(hardenedFetch).toHaveBeenCalledTimes(1);
});

it('keeps model substitution and actual framing together for an edit, allowing rounding on matching results', async () => {
  await setNativeMediaEnabled('doubao', 'image', true);
  fixture.width = 2047;
  fixture.height = 1152;
  const landscape = await runTask(payload('image', { native_aspect_ratio: '16:9' }));
  expect(await finishedJob(landscape.id)).not.toHaveProperty('aspectMismatch');
  fixture.width = 1152;
  fixture.height = 2047;
  vi.mocked(submitDoubaoMedia).mockResolvedValueOnce({ conversationId: '492', url: variants.url, actualModel: 'Seedream 5.5' });
  const modelKey = 'doubao-native-image/seedream-4.5';
  const edit = await runTask(editPayload([localImage()], { modelKey, native_aspect_ratio: '16:9' }));
  await finishedJob(edit.id);
  const { result } = await fetchTaskResult({ taskId: edit.id });
  expect(result.provenance).toMatchObject({ modelKey: 'doubao-native-image/seedream-5.5',
    params: { ...portrait, requestedModelKey: modelKey } });
});

it.each(['image', 'video'] as const)('keeps invalid transparency or duration for %s out of the project without resubmission', async kind => {
  await setNativeMediaEnabled('doubao', kind, true);
  fixture.transparent = false;
  if (kind === 'video') vi.mocked(probeMediaMetadata).mockResolvedValueOnce({ kind, hasAudio: true, width: 720, height: 1280, durationSeconds: 5 });
  const initial = await runTask(payload(kind, kind === 'image' ? { native_background: 'transparent' } : { native_duration: 15 }));
  expect((await finishedJob(initial.id)).status).toBe('fail');
  const { result } = await fetchTaskResult({ taskId: initial.id });
  expect(result.status).toBe('failed');
  expect(result.assets).toEqual([]);
  expect(result.error).toContain(kind === 'image' ? '透明通道' : '视频时长');
  expect(submitDoubaoMedia).toHaveBeenCalledTimes(1);
});
