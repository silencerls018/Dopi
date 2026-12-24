import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';
import { buildElevenVideoForm } from './elevenMusicVideo';
import { runElevenLabsAudioTask } from './elevenLabsAudioTask';
import type { AudioTaskInput } from './audioTaskRunner';
import { ensureExecutable } from './export/ensureExecutable';
import { resolveFfmpegPath } from './export/ffmpegPath';
import * as media from './export/mediaProbe';
import { absolutePathFromLocalAssetUrlAnyProject } from './assets/localAssetFile';
import { hardenedFetch } from './hardenedFetch';

vi.mock('./assets/localAssetFile', () => ({ absolutePathFromLocalAssetUrlAnyProject: vi.fn() }));
vi.mock('./hardenedFetch', () => ({ hardenedFetch: vi.fn() }));
vi.mock('./projects/repository', () => ({ resolveProjectRelativePath: vi.fn() }));
vi.mock('./assets/localFileImport', () => ({ importLocalFile: vi.fn(async ({ fileName }) => ({
  id: fileName, name: fileName, data: { url: `oxlyc-local://asset/p/${fileName}` },
})) }));

const model = 'music_v2_5';
const clip = 'data:video/mp4;base64,AAEC';
const localUrl = 'oxlyc-local://asset/p/demo.mp4';
const remoteUrl = 'https://example.test/demo.webm';
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('ElevenLabs video scoring multipart input', () => {
  it('probes an actual MP4 with the bundled tools and streams a local file without an explicit description', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-test-video-'));
    const file = path.join(dir, 'private name.mp4');
    try {
      const binary = resolveFfmpegPath();
      ensureExecutable(binary);
      execFileSync(binary, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=32x32:d=1', '-c:v', 'mpeg4', file], { windowsHide: true });
      vi.mocked(absolutePathFromLocalAssetUrlAnyProject).mockReturnValue(file);
      const form = await buildElevenVideoForm([localUrl], {}, ' ', model);
      expect(form.durationMs).toBe(1000);
      const uploaded = form.get('videos') as File;
      expect(uploaded.name).toBe('clip-1.mp4');
      expect(uploaded.size).toBe(fs.statSync(file).size);
      expect(Buffer.from(await uploaded.arrayBuffer())).toEqual(fs.readFileSync(file));
      expect(form.has('description')).toBe(false);
      expect(form.getAll('tags')).toEqual([]);
      expect(form.get('add_sfx')).toBe('false');
      await expect(buildElevenVideoForm([localUrl], { use_audio_as_reference: true }, '', model)).rejects.toThrow('没有音轨');
      fs.truncateSync(file, 200 * 1024 * 1024 + 1);
      await expect(buildElevenVideoForm([localUrl], {}, '', model)).rejects.toThrow('200 MB');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('preserves file order and sends one form entry for each video and tag', async () => {
    const probe = vi.spyOn(media, 'probeMediaMetadata').mockResolvedValue({ kind: 'video', durationSeconds: 300, hasAudio: true });
    vi.mocked(hardenedFetch).mockResolvedValue({ bytes: Buffer.from('video'), contentType: 'video/webm', status: 200, truncated: false, finalUrl: remoteUrl });
    const form = await buildElevenVideoForm([clip, remoteUrl], {
      video_tags: '晨光， 轻松, pop, ', add_sfx: true, separate_tracks: true, use_audio_as_reference: true,
    }, ' Piano ', model);
    expect(form.durationMs).toBe(600000);
    expect(form.getAll('tags')).toEqual(['晨光', '轻松', 'pop']);
    expect(form.get('model_id')).toBe(model);
    expect(form.get('description')).toBe('Piano');
    expect(form.get('add_sfx')).toBe('true');
    expect(form.get('separate_tracks')).toBe('true');
    expect(form.get('use_audio_as_reference')).toBe('true');
    expect(form.getAll('videos').map(v => (v as File).name)).toEqual(['clip-1.mp4', 'clip-2.webm']);
    expect(hardenedFetch).toHaveBeenCalledWith(remoteUrl, expect.objectContaining({ maxBytes: 200 * 1024 * 1024 - 3 }));
    expect(probe.mock.calls.every(([file]) => !fs.existsSync(file))).toBe(true);
  });

  it('rejects invalid counts, unsupported sources and excessive text before any download', async () => {
    for (const urls of [[], Array(11).fill(remoteUrl), [null]]) {
      await expect(buildElevenVideoForm(urls, {}, '', model)).rejects.toThrow('1–10');
    }
    await expect(buildElevenVideoForm([remoteUrl], { video_tags: Array(11).fill('pop').join(',') }, '', model)).rejects.toThrow('10 个风格');
    await expect(buildElevenVideoForm([remoteUrl], {}, 'x'.repeat(4101), model)).rejects.toThrow('4100');
    await expect(buildElevenVideoForm(['file:///invalid'], {}, '', model)).rejects.toThrow('第 1 个视频');
    expect(hardenedFetch).not.toHaveBeenCalled();
  });

  it('stops on invalid media and combined duration overflow, cleaning temporary clips', async () => {
    const probe = vi.spyOn(media, 'probeMediaMetadata').mockResolvedValue({ kind: 'video', durationSeconds: 300.001, hasAudio: true })
      .mockResolvedValueOnce({ kind: 'audio', durationSeconds: 2, hasAudio: true });
    await expect(buildElevenVideoForm([clip], {}, '', model)).rejects.toThrow('第 1 个视频');
    await expect(buildElevenVideoForm([clip, clip], {}, '', model)).rejects.toThrow('10 分钟');
    expect(probe.mock.calls.every(([file]) => !fs.existsSync(file))).toBe(true);
  });

  it('routes one multipart request through the native adapter and imports both tracks with the combined duration', async () => {
    vi.spyOn(media, 'probeMediaMetadata').mockResolvedValue({ kind: 'video', durationSeconds: 7.5, hasAudio: true });
    const archive = zipSync({ 'music.mp3': Buffer.from('ID3-music'), 'sfx.mp3': Buffer.from('ID3-sfx') });
    const post = vi.fn(async (_url: string, _init: RequestInit) => new Response(archive, { headers: { 'Content-Type': 'application/zip' } }));
    vi.stubGlobal('fetch', post);
    const output = await runElevenLabsAudioTask({
      vendor: { key: 'elevenlabs' }, model: { modelKey: model, meta: { elevenLabs: { id: model, capability: 'music' } } },
      apiKey: 'local-fixture', projectId: 'p', taskId: 't', nodeId: 'target', kind: 'text_to_audio',
      request: { kind: 'text_to_audio', prompt: '', extras: {
        archetype: { modeId: 'video_music' }, archetypeInput: { reference_video_urls: [clip, clip] },
        video_tags: 'ambient', add_sfx: true, separate_tracks: true, finetune_id: 'custom', finetune_strength: 0.3, sign_with_c2pa: true,
      } },
    } as AudioTaskInput);
    expect(post).toHaveBeenCalledOnce();
    const [endpoint, init] = post.mock.calls[0];
    expect(endpoint).toBe('https://api.elevenlabs.io/v1/music/video-to-music?output_format=mp3_44100_128');
    const form = init.body as FormData;
    expect(form.getAll('videos')).toHaveLength(2);
    expect(form.get('finetune_strength')).toBe('0.3');
    expect(form.get('sign_with_c2pa')).toBe('true');
    expect(output.raw).toMatchObject({ elevenLabsMode: 'video_music', separateTracks: true });
    expect(output.assets.map(asset => asset.assetName)).toEqual(['music.mp3', 'sfx.mp3']);
    expect(output.assets.every(asset => asset.durationSeconds === 15)).toBe(true);
  });
});
