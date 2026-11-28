import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { zipSync } from 'fflate';
vi.mock('./assets/localAssetFile', () => ({ readOxlycLocalAsset: () => null }));
vi.mock('./projects/repository', () => ({ resolveProjectRelativePath: (project: string, file: string) => path.join(process.env.ELEVEN_TEST_ROOT!, project, file) }));
vi.mock('./assets/localFileImport', () => ({ importLocalFile: vi.fn(async (input) => ({ id: input.fileName, name: input.fileName, data: { url: `oxlyc-local://asset/p/${input.fileName}` } })) }));
vi.mock('./export/mediaProbe', () => ({ probeMediaMetadata: vi.fn(async () => ({ hasAudio: true, durationSeconds: 60 })) }));
import { runElevenLabsAudioTask, decodeElevenStems } from './elevenLabsAudioTask';
import { buildElevenMusicPlan } from './catalog/elevenLabsMusicPlan';
import { elevenLabsOperation, type ElevenModel } from './catalog/elevenLabsSchema';
import { probeMediaMetadata } from './export/mediaProbe';
import type { AudioTaskInput } from './audioTaskRunner';

let root: string;
const bytes = new Uint8Array([73, 68, 51, 4, 0]);
const music: ElevenModel = { id: 'music_v2_5', name: 'Music', capability: 'music' };
const input = (spec = music, mode = 'reference_music', extras: Record<string, unknown> = {}): AudioTaskInput => ({
  vendor: { key: 'elevenlabs', baseUrlHint: 'https://api.elevenlabs.io' }, model: { modelKey: spec.id, meta: { elevenLabs: spec } },
  apiKey: 'configured-key', projectId: 'p', taskId: 't', nodeId: 'n', kind: 'text_to_audio',
  mapping: { create: elevenLabsOperation(spec) }, request: { kind: 'text_to_audio', prompt: 'cinematic, piano, no vocals', extras: {
    archetype: { id: `elevenlabs-${spec.id}`, modeId: mode }, archetypeInput: { reference_audio_urls: ['data:audio/wav;base64,AAAA'] },
    audio_start_seconds: 10, audio_end_seconds: 20, music_length_ms: 30000, ...extras,
  } },
} as AudioTaskInput);
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'eleven-audio-test-')); vi.stubEnv('ELEVEN_TEST_ROOT', root); vi.mocked(probeMediaMetadata).mockResolvedValue({ kind: 'audio', hasAudio: true, durationSeconds: 60 }); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });
const successfulFetch = () => vi.fn(async (url: string, init: RequestInit) => {
  expect(init.headers).toMatchObject({ 'xi-api-key': 'configured-key' });
  return url.includes('/upload') ? Response.json({ song_id: 'stored-song' }) : new Response(bytes, { headers: { 'content-type': 'audio/mpeg' } });
});

describe('ElevenLabs native audio operations', () => {
  it('probes a real WAV with the bundled ffprobe before converting it', async () => {
    const real = await vi.importActual<typeof import('./export/mediaProbe')>('./export/mediaProbe');
    vi.mocked(probeMediaMetadata).mockImplementationOnce(real.probeMediaMetadata);
    const wav = Buffer.alloc(44 + 8000 * 5 * 2);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    vi.stubGlobal('fetch', successfulFetch());
    const result = await runElevenLabsAudioTask(input({ id: 'sts', name: 'STS', capability: 'conversion' }, 'conversion', {
      voice_id: 'voice', archetypeInput: { reference_audio_urls: [`data:audio/wav;base64,${wav.toString('base64')}`] },
    }));
    expect(result.assets[0].durationSeconds).toBe(5);
  });
  it('converts the connected performance with the chosen voice using multipart, not TTS', async () => {
    const fetch = successfulFetch(); vi.stubGlobal('fetch', fetch);
    const result = await runElevenLabsAudioTask(input({ id: 'eleven_multilingual_sts_v2', name: 'STS', capability: 'conversion' }, 'conversion', { voice_id: 'my-clone', remove_background_noise: true }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://api.elevenlabs.io/v1/speech-to-speech/my-clone?output_format=mp3_44100_128');
    const form = fetch.mock.calls[0][1].body as FormData;
    expect(form.get('audio')).toBeInstanceOf(Blob); expect(form.get('model_id')).toBe('eleven_multilingual_sts_v2'); expect(form.get('remove_background_noise')).toBe('true');
    expect(result.assets[0]).toMatchObject({ type: 'audio', durationSeconds: 60 });
  });
  it('refuses an overlong conversion or invalid reference before any paid request', async () => {
    const fetch = successfulFetch(); vi.stubGlobal('fetch', fetch);
    vi.mocked(probeMediaMetadata).mockResolvedValueOnce({ kind: 'audio', hasAudio: true, durationSeconds: 301 });
    await expect(runElevenLabsAudioTask(input({ id: 'sts', name: 'STS', capability: 'conversion' }, 'conversion', { voice_id: 'v' }))).rejects.toThrow('5 分钟');
    await expect(runElevenLabsAudioTask(input(music, 'reference_music', { audio_end_seconds: 45 }))).rejects.toThrow('30 秒');
    await expect(runElevenLabsAudioTask(input(music, 'inpaint', { audio_end_seconds: 11 }))).rejects.toThrow('至少 3 秒');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('uploads once, reuses the stored song after failed generation, and builds a native conditioning plan', async () => {
    const fetch = successfulFetch(); vi.stubGlobal('fetch', fetch);
    fetch.mockImplementationOnce(async () => Response.json({ song_id: 'stored-song' }));
    fetch.mockImplementationOnce(async () => new Response('', { status: 503 }));
    await expect(runElevenLabsAudioTask(input())).rejects.toThrow('HTTP 503');
    await runElevenLabsAudioTask(input());
    expect(fetch.mock.calls.filter(([url]) => url.includes('/upload'))).toHaveLength(1);
    const body = JSON.parse(fetch.mock.calls[2][1].body as string);
    expect(body).not.toHaveProperty('prompt'); expect(body).not.toHaveProperty('force_instrumental');
    expect(body.composition_plan.chunks[0]).toMatchObject({ duration_ms: 30000, conditioning_ref: { song_id: 'stored-song', range: { start_ms: 10000, end_ms: 20000 } } });
  });
  it('isolates uploads by account and project and coalesces simultaneous uploads', async () => {
    const fetch = vi.fn(async (url: string) => url.includes('/upload') ? Response.json({ song_id: 'stored-song' }) : new Response(bytes)); vi.stubGlobal('fetch', fetch);
    await Promise.all([runElevenLabsAudioTask(input()), runElevenLabsAudioTask(input())]);
    expect(fetch.mock.calls.filter(([url]) => url.includes('/upload'))).toHaveLength(1);
    await runElevenLabsAudioTask({ ...input(), apiKey: 'another-key' });
    await runElevenLabsAudioTask({ ...input(), projectId: 'another-project' });
    expect(fetch.mock.calls.filter(([url]) => url.includes('/upload'))).toHaveLength(3);
    expect(fs.readFileSync(path.join(root, 'p', '.oxlyc/elevenlabs-songs', fs.readdirSync(path.join(root, 'p', '.oxlyc/elevenlabs-songs'))[0]), 'utf8')).not.toContain('configured-key');
  });
  it('keeps the original prefix and suffix around a replacement and splits long chunks within official limits', () => {
    const plan = buildElevenMusicPlan('inpaint', { audio_start_seconds: 10, audio_end_seconds: 140 }, 'piano', 180000, 'original');
    expect(plan.chunks[0]).toEqual({ song_id: 'original', range: { start_ms: 0, end_ms: 10000 } });
    expect(plan.chunks.at(-1)).toEqual({ song_id: 'original', range: { start_ms: 140000, end_ms: 180000 } });
    expect(plan.chunks.slice(1, -1).map(c => c.duration_ms)).toEqual([65000, 65000]);
    const reference = buildElevenMusicPlan('reference_music', { music_length_ms: 121000 }, 'piano', 60000, 'original');
    expect(reference.chunks.map(c => c.duration_ms)).toEqual([60500, 60500]);
    expect(reference.chunks[1]).not.toHaveProperty('conditioning_ref');
  });
  it('decodes a real ZIP and saves each stem with a distinct name, without extracting archive paths', async () => {
    const zip = zipSync({ '../vocals.mp3': bytes, 'folder/instrumental.mp3': bytes });
    const fetch = vi.fn(async () => new Response(zip, { headers: { 'content-type': 'application/zip' } })); vi.stubGlobal('fetch', fetch);
    const result = await runElevenLabsAudioTask(input({ id: 'elevenlabs-stem-separation', name: '分轨', capability: 'stems' }, 'stems', { stem_variation_id: 'two_stems_v1' }));
    expect(result.assets.map(a => a.assetName)).toEqual(['vocals.mp3', 'instrumental.mp3']);
    expect(result.assets.every(a => a.type === 'audio')).toBe(true);
    expect(() => decodeElevenStems(zipSync({ 'only.mp3': bytes }))).toThrow('不完整');
  });
  it('does not retry an ambiguous paid upload and does not forward keys to changed origins', async () => {
    const fetch = vi.fn(async () => { throw new Error('network'); }); vi.stubGlobal('fetch', fetch);
    await expect(runElevenLabsAudioTask(input())).rejects.toThrow('不会自动重发'); expect(fetch).toHaveBeenCalledTimes(1);
    await expect(runElevenLabsAudioTask({ ...input(), vendor: { ...input().vendor, baseUrlHint: 'https://other.example' } })).rejects.toThrow('官方接入地址');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
