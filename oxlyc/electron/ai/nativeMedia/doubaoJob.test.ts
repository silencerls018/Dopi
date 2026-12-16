import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NativeMediaKind } from './contract';
import { runDoubaoMedia, type DoubaoMediaInput } from '../doubaoAgent/media';
import { setNativeMediaEnabled } from './service';
import { runTask, fetchTaskResult, taskCache, createProject, findTaskMapping, upsertModelCatalogMapping, writeAsset } from '../../runtime';
import { mintSpendGrant } from '../../spendGrant';
import { absolutePathFromLocalAssetUrl } from '../../assets/localAssetFile';
import { resumeDoubaoMedia, submitDoubaoMedia } from '../doubaoAgent/runtime';
import { runNativeMedia } from './worker';
import { probeMediaMetadata } from '../../export/mediaProbe';
import { hardenedFetch } from '../../hardenedFetch';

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
  resolveDoubaoLocation: () => ({}),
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

it('keeps a lost observation recoverable and only resumes the original paid task on request', async () => {
  await setNativeMediaEnabled('doubao', 'video', true);
  const turn = { conversationId: '492', runId: '119', localMessageId: 'video-119' };
  const proof = { modelName: 'Seedance 2.0 Fast', controls: { model: 'native_fast', ratio: 'auto', duration: 4 }, attachmentDigest: 'a'.repeat(64) };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(submitDoubaoMedia).mockImplementationOnce(async input => {
    input.onSubmitted?.(turn.conversationId, turn, proof);
    input.onProgress?.('confirmation');
    await gate;
    throw Object.assign(new Error('查询中断，可重新拉取原任务'), { code: 'DOUBAO_MEDIA_PENDING' });
  });
  const { vendor, request } = payload('video', { native_duration: 4 });
  const task = await runTask({ vendor, request });
  const query = { ...request.extras, vendor, taskId: task.id, taskKind: request.kind };
  const poll = async () => (await fetchTaskResult(query)).result;
  try {
    await vi.waitFor(async () => expect(await poll()).toMatchObject({ status: 'running', raw: { doubaoProgress: 'confirmation' } }));
  } finally { release(); }
  await vi.waitFor(async () => expect(await poll()).toMatchObject({ status: 'running',
    raw: { doubaoProgress: 'paused', fail_reason: '查询中断，可重新拉取原任务' } }));
  expect(JSON.stringify((await poll()).raw)).not.toContain('video-119');
  expect(resumeDoubaoMedia).not.toHaveBeenCalled();
  taskCache.delete(task.id);
  vi.mocked(resumeDoubaoMedia).mockResolvedValueOnce({ conversationId: '492', url: 'https://media.byteimg.com/video' });
  await Promise.all([1, 2].map(() => fetchTaskResult({ ...query, resumeDoubao: true })));
  expect((await finishedJob(task.id)).status).toBe('success');
  expect(await poll()).toMatchObject({ status: 'succeeded', assets: [{ type: 'video' }] });
  expect(resumeDoubaoMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ turn, proof, expectedAccount: 'a'.repeat(64) }), expect.anything());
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
    throw new Error('需要确认');
  });
  const first = await runTask(payload('video', { native_duration: 4, native_resolution: '720p' }));
  expect(await finishedJob(first.id)).toMatchObject({ status: 'fail', sessionId: '492' });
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
    { mimeType: 'image/webp', base64: webp }, { mimeType: 'image/png', base64: fixture.png.toString('base64') },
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
  expect(sent.referenceImages?.[0]).toEqual({ mimeType: 'image/webp', base64: webp });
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
