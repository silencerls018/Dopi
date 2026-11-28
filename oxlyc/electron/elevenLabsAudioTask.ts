import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { unzipSync } from 'fflate';
import { readOxlycLocalAsset } from './assets/localAssetFile';
import { parseDataUrl } from './assets/assetBytes';
import { hardenedFetch } from './hardenedFetch';
import { probeMediaMetadata } from './export/mediaProbe';
import { resolveProjectRelativePath } from './projects/repository';
import { writeJsonFileAtomic } from './jsonFile';
import { importLocalFile } from './assets/localFileImport';
import { taskTemplateParams } from './catalog/taskParams';
import { ELEVENLABS_ORIGIN, elevenLabsPurpose, record } from './catalog/elevenLabsSchema';
import { buildElevenMusicPlan, elevenAudioMode } from './catalog/elevenLabsMusicPlan';
import type { AudioTaskInput } from './audioTaskRunner';
import type { TaskResult } from './runtime';

const MAX_FILE = 100 * 1024 * 1024; // Oxlyc memory bound; not an asserted provider limit.
const MAX_RESPONSE = 300 * 1024 * 1024;
const songUploads = new Map<string, Promise<string>>();
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

async function boundedBytes(response: Response, limit: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw new Error('音频文件超过本地处理大小上限。'); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('ElevenLabs 返回了空文件。');
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > limit) throw new Error('音频文件超过本地处理大小上限。'); parts.push(next.value); }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
  if (!size) throw new Error('ElevenLabs 返回了空文件。');
  return Buffer.concat(parts);
}

async function post(apiKey: string, endpoint: string, body: FormData | Record<string, unknown>): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${ELEVENLABS_ORIGIN}${endpoint}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20 * 60_000),
      headers: { 'xi-api-key': apiKey, ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error('ElevenLabs 请求结果未确认，可能已经计费。请先到官网核对任务与额度，再决定是否重新执行；本次不会自动重发。');
  }
  if (!response.ok) {
    // Read only the documented status code, never echo a potentially credential-reflecting response.
    const payload = record(await response.json().catch(() => ({}))), detail = record(payload.detail);
    const code = String(detail.status || '');
    const hints: Record<string, string> = {
      quota_exceeded: '额度不足', voice_not_found: '目标音色不存在，请刷新音色列表',
      music_copyright_violation: '版权检查未通过；被拒绝的音乐上传仍可能按官方规则收费',
      insufficient_permissions: 'API Key 缺少此功能权限',
    };
    const hint = hints[code] || (response.status === 401 ? '密钥无效' : response.status === 403 ? '账号或密钥未开放此功能' : response.status === 429 ? '额度或并发受限' : response.status === 422 ? '参数或素材未通过官方检查，请核对格式、选区与账号权限' : '服务端处理失败，请到官网核对任务状态');
    throw new Error(`ElevenLabs HTTP ${response.status}：${hint}。`);
  }
  return response;
}

async function sourceAudio(url: string) {
  const local = readOxlycLocalAsset(url);
  const audio = local || (url.startsWith('data:') ? { ...parseDataUrl(url), fileName: 'source.audio' }
    : /^https?:\/\//i.test(url) ? { ...(await hardenedFetch(url, { timeoutMs: 60000, maxBytes: MAX_FILE, allowContentTypes: ['audio/', 'video/', 'application/octet-stream'] })), fileName: 'source.audio' } : null);
  if (!audio?.bytes.length || audio.bytes.length > MAX_FILE) throw new Error('请选择有效音频；Dopi 单文件处理上限为 100 MB。');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-eleven-audio-'));
  const temporary = path.join(folder, 'source.audio');
  try {
    fs.writeFileSync(temporary, audio.bytes);
    const metadata = await probeMediaMetadata(temporary, { runProcess: (command, args) => new Promise((resolve, reject) => {
      execFile(command, args, { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(error) : resolve({ code: 0, stdout, stderr }));
    }) });
    if (!metadata.hasAudio || !metadata.durationSeconds || !Number.isFinite(metadata.durationSeconds)) throw new Error('无法确认音频时长，请先转换为有效的 MP3 或 WAV。');
    return { bytes: audio.bytes, contentType: audio.contentType || 'application/octet-stream', fileName: path.basename(audio.fileName || 'source.audio'), durationMs: Math.floor(metadata.durationSeconds * 1000) };
  } finally { fs.unlinkSync(temporary); fs.rmdirSync(folder); }
}

type SourceAudio = Awaited<ReturnType<typeof sourceAudio>>;
function audioForm(audio: SourceAudio, key: string): FormData {
  const form = new FormData();
  form.append(key, new Blob([Uint8Array.from(audio.bytes)], { type: audio.contentType }), audio.fileName);
  return form;
}
function songCache(projectId: string, apiKey: string, bytes: Uint8Array) {
  const key = hash(`${hash(apiKey)}:${hash(bytes)}`);
  const file = resolveProjectRelativePath(projectId, `.oxlyc/elevenlabs-songs/${key}.json`);
  return { file, get: () => { try { const value = record(JSON.parse(fs.readFileSync(file, 'utf8'))); return typeof value.songId === 'string' && value.songId.length <= 100 ? value.songId : ''; } catch { return ''; } },
    set: (songId: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeJsonFileAtomic(file, { songId }); } };
}
async function storedSong(projectId: string, apiKey: string, audio: SourceAudio): Promise<string> {
  const cache = songCache(projectId, apiKey, audio.bytes), existing = cache.get();
  if (existing) return existing;
  const pending = songUploads.get(cache.file);
  if (pending) return pending;
  const upload = (async () => {
    const response = record(await (await post(apiKey, '/v1/music/upload', audioForm(audio, 'file'))).json());
    const songId = typeof response.song_id === 'string' ? response.song_id : '';
    if (!songId || songId.length > 100) throw new Error('音乐已上传但未收到音乐编号，请先到官网核对；不要重复上传。');
    cache.set(songId); // Save before generation so a later failure does not charge another upload.
    return songId;
  })().finally(() => songUploads.delete(cache.file));
  songUploads.set(cache.file, upload);
  return upload;
}

export function decodeElevenStems(bytes: Uint8Array): { name: string; bytes: Uint8Array; contentType: string }[] {
  let total = 0, count = 0;
  const files = unzipSync(bytes, { filter: file => {
    if (!/\.(mp3|wav|ogg|opus|flac)$/i.test(file.name)) return false;
    count++; total += file.originalSize;
    if (count > 6 || file.originalSize > MAX_FILE || total > MAX_RESPONSE) throw new Error('分轨文件超过本地处理上限。');
    return true;
  } });
  const tracks = Object.entries(files).map(([name, data]) => ({ name: path.posix.basename(name.replace(/\\/g, '/')), bytes: data,
    contentType: /\.wav$/i.test(name) ? 'audio/wav' : /\.(ogg|opus)$/i.test(name) ? 'audio/ogg' : /\.flac$/i.test(name) ? 'audio/flac' : 'audio/mpeg' }));
  if (![2, 6].includes(tracks.length) || tracks.some(t => !t.bytes.length)) throw new Error('官方分轨结果不完整，未得到 2 或 6 个音轨。请核对任务结果后再决定是否重试。');
  return tracks;
}

export async function runElevenLabsAudioTask(input: AudioTaskInput): Promise<TaskResult> {
  const { request, model, apiKey, projectId, taskId, kind } = input;
  if (new URL(input.vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN) throw new Error('ElevenLabs 原生音频流程只支持官方接入地址。');
  const capability = elevenLabsPurpose(model.meta);
  if (!capability) throw new Error('模型缺少 ElevenLabs 能力信息，请刷新模型。');
  const mode = elevenAudioMode(request.extras, capability), params = taskTemplateParams(request);
  const allowed = capability === 'music' ? ['music', ...(['music_v2', 'music_v2_5'].includes(model.modelKey) ? ['reference_music', 'inpaint'] : [])]
    : capability === 'speech' ? ['speech', ...(record(record(model.meta).elevenLabs).canConvert ? ['conversion'] : [])] : [capability];
  if (!allowed.includes(mode)) throw new Error('当前模型不支持所选音频模式，请重新选择。');
  const format = String(params.output_format || (capability === 'music' ? 'auto' : 'mp3_44100_128'));
  const validFormats = capability === 'music' ? ['auto', 'mp3_44100_128', 'mp3_48000_192'] : ['mp3_44100_128', 'mp3_44100_192', 'wav_44100'];
  if (!validFormats.includes(format)) throw new Error('请选择支持的音频输出格式。');
  if (capability === 'stems' && format.startsWith('wav')) throw new Error('官方分轨接口不提供 WAV 输出，请选择 MP3。');
  const query = `?output_format=${encodeURIComponent(format)}`;
  let response: Response, audio: SourceAudio | undefined;
  if (['conversion', 'stems', 'reference_music', 'inpaint'].includes(mode)) {
    const refs = params.reference_audio_urls;
    if (!Array.isArray(refs) || refs.length !== 1 || typeof refs[0] !== 'string') throw new Error('请连接或上传一个输入音频；每次只能处理一个。');
    audio = await sourceAudio(refs[0]);
  }
  if (mode === 'conversion') {
    if (audio!.durationMs > 300000 || audio!.bytes.length > 50 * 1024 * 1024) throw new Error('声音转换的输入不能超过 5 分钟或 50 MB。');
    const voice = String(params.voice_id || '');
    if (!/^[\w-]+$/.test(voice)) throw new Error('请先选择一个目标音色。');
    const form = audioForm(audio!, 'audio');
    form.append('model_id', model.modelKey); form.append('remove_background_noise', String(params.remove_background_noise === true));
    response = await post(apiKey, `/v1/speech-to-speech/${encodeURIComponent(voice)}${query}`, form);
  } else if (mode === 'stems') {
    const variation = String(params.stem_variation_id || 'six_stems_v1');
    if (!['two_stems_v1', 'six_stems_v1'].includes(variation)) throw new Error('请选择 2 轨或 6 轨分离。');
    const form = audioForm(audio!, 'file'); form.append('stem_variation_id', variation);
    response = await post(apiKey, `/v1/music/stem-separation${query}`, form);
  } else if (mode === 'reference_music' || mode === 'inpaint') {
    // Validate the entire plan before incurring upload cost.
    buildElevenMusicPlan(mode, params, request.prompt, audio!.durationMs, 'validation');
    const songId = await storedSong(projectId, apiKey, audio!);
    response = await post(apiKey, `/v1/music${query}`, { model_id: model.modelKey, store_for_inpainting: true,
      composition_plan: buildElevenMusicPlan(mode, params, request.prompt, audio!.durationMs, songId) });
  } else if (mode === 'music') {
    const duration = Number(params.music_length_ms ?? 30000);
    if (!request.prompt.trim() || request.prompt.length > 4100 || !Number.isInteger(duration) || duration < 3000 || duration > 600000) throw new Error('配乐需填写不超过 4100 字的描述，时长为 3 秒–10 分钟。');
    response = await post(apiKey, `/v1/music${query}`, { model_id: model.modelKey, prompt: request.prompt, music_length_ms: duration, force_instrumental: params.force_instrumental !== false,
      ...(['music_v2', 'music_v2_5'].includes(model.modelKey) ? { store_for_inpainting: true } : {}) });
  } else {
    const voice = String(params.voice_id || '');
    if (!/^[\w-]+$/.test(voice) || !request.prompt.trim()) throw new Error('请填写台词并选择音色。');
    response = await post(apiKey, `/v1/text-to-speech/${encodeURIComponent(voice)}${query}`, { model_id: model.modelKey, text: request.prompt,
      ...(['eleven_v4', 'eleven_v4_turbo'].includes(model.modelKey) ? { voice_settings: { stability: Number(params.stability ?? 0.5), similarity_boost: Number(params.similarity_boost ?? 0.75) } } : {}) });
  }
  const bytes = await boundedBytes(response, MAX_RESPONSE);
  const contentType = (response.headers.get('content-type') || '').split(';')[0];
  if (mode !== 'stems' && contentType && !contentType.startsWith('audio/') && contentType !== 'application/octet-stream') throw new Error('ElevenLabs 返回的不是音频文件。');
  const songId = response.headers.get('song-id');
  if (capability === 'music' && songId && songId.length <= 100) songCache(projectId, apiKey, bytes).set(songId);
  const tracks = mode === 'stems' ? decodeElevenStems(bytes) : [{ name: `${mode}-${taskId}.${format.startsWith('wav') ? 'wav' : 'mp3'}`, bytes,
    contentType: contentType.startsWith('audio/') ? contentType : format.startsWith('wav') ? 'audio/wav' : 'audio/mpeg' }];
  if (mode === 'stems' && tracks.length !== (params.stem_variation_id === 'two_stems_v1' ? 2 : 6)) throw new Error('分轨结果数量与所选方式不一致，请先核对官网结果。');
  const assets: TaskResult['assets'] = [];
  for (const track of tracks) {
    const saved = await importLocalFile({ projectId, bytes: Uint8Array.from(track.bytes).buffer, contentType: track.contentType, fileName: track.name, kind: 'generated' }) as { id?: string; name?: string; data?: { url?: string } };
    if (!saved.data?.url) throw new Error('音频结果保存失败，请核对项目存储空间。');
    assets.push({ type: 'audio', url: saved.data.url, assetId: saved.id, assetName: mode === 'stems' ? track.name : saved.name,
      ...(audio && ['conversion', 'stems', 'inpaint'].includes(mode) ? { durationSeconds: audio.durationMs / 1000 } : {}) });
  }
  return { id: taskId, kind, status: 'succeeded', assets, raw: { elevenLabsMode: mode, ...(songId ? { songId } : {}) } };
}
