import { apiSecret, elevenRequest, ElevenConnectionError, sameElevenAccess, type ElevenAccess, withElevenWork } from './elevenAccess';
import { uiText } from '../i18n/uiText'
import { readCatalog, mutateCatalog } from './catalogStore';
import { elevenLabsCredential, upsertElevenModels } from './elevenLabsCatalog';
import { elevenLabsCloneAccountIssue, elevenLabsHttpError } from './elevenLabsErrors';
import { ELEVEN_STEMS_MODEL, ELEVENLABS_VENDOR, musicModelsFromOpenApi, parseElevenModels, parseElevenVoices, record, type ElevenModel, type ElevenVoice, type ElevenLabsRefreshResult, type ElevenLabsCloneRequest, type ElevenLabsCloneResult } from './elevenLabsSchema';

export async function elevenLabsJsonRequest(path: string, apiKey?: ElevenAccess, init: RequestInit = {}, redactions: string[] = []): Promise<unknown> {
  const response = await elevenRequest(apiKey, path, {
    ...init, redirect: 'error', signal: AbortSignal.timeout(init.method === 'POST' ? 120_000 : 20_000),
  }).catch(error => {
    if (error instanceof ElevenConnectionError) throw error;
    throw new Error(init.method === 'POST' ? '上传结果未确认，请先到 ElevenLabs 官网核对音色列表，以免重复创建。' : init.method === 'DELETE' ? '删除结果未确认，请先刷新音色列表核对，避免重复操作。' : '无法读取 ElevenLabs，请检查网络后重试。');
  });
  if (!response.ok) {
    // Read only structured error fields; never echo a raw gateway response or credentials.
    const body: unknown = await response.json().catch(() => null);
    throw new Error(elevenLabsHttpError(response.status, body, [apiSecret(apiKey), ...redactions]));
  }
  return response.status === 204 ? null : response.json();
}
const jsonRequest = elevenLabsJsonRequest;

export async function listElevenLabsVoices(apiKey: ElevenAccess): Promise<ElevenVoice[]> {
  const voices: ElevenVoice[] = [], seen = new Set<string>();
  let next = '';
  for (let page = 0; page < 100; page++) {
    const result = record(await jsonRequest(`/v2/voices?page_size=100${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`, apiKey));
    voices.push(...parseElevenVoices(result));
    if (!result.has_more) return [...new Map(voices.map(v => [v.id, v])).values()];
    next = typeof result.next_page_token === 'string' ? result.next_page_token : '';
    if (!next || seen.has(next)) throw new Error('音色分页信息不完整，原音色列表已保留。');
    seen.add(next);
  }
  throw new Error('音色列表过长，本次刷新未覆盖原列表。');
}

let refreshing: Promise<ElevenLabsRefreshResult> | undefined;
export function refreshElevenLabsModels(): Promise<ElevenLabsRefreshResult> {
  if (refreshing) return refreshing;
  refreshing = withElevenWork(refresh).finally(() => { refreshing = undefined; });
  return refreshing;
}

async function refresh(): Promise<ElevenLabsRefreshResult> {
  try {
    const key = elevenLabsCredential();
    // Music's enum is published in OpenAPI, not in the TTS model-list capability flags.
    const [models, voices, music] = await Promise.allSettled([
      jsonRequest('/v1/models', key).then(parseElevenModels), listElevenLabsVoices(key),
      jsonRequest('/openapi.json').then(musicModelsFromOpenApi),
    ]);
    const warnings: string[] = [];
    if (models.status === 'rejected') warnings.push(`配音模型未刷新：${models.reason instanceof Error ? models.reason.message : '读取失败'}`);
    if (voices.status === 'rejected') warnings.push(`音色未刷新：${voices.reason instanceof Error ? voices.reason.message : '读取失败'}`);
    if (music.status === 'rejected' || !music.value.length) warnings.push('音乐版本未能从官方接口说明刷新，保留现有版本。');
    // Read again after network waits, preserving concurrent edits and detecting key changes.
    if (!sameElevenAccess(elevenLabsCredential(), key)) throw new Error('凭证在刷新期间发生变化，请重新刷新。');
    const state = readCatalog();
    const supported: ElevenModel[] = models.status === 'fulfilled' ? models.value.supported : state.models
      .filter(m => m.vendorKey === ELEVENLABS_VENDOR && ['speech', 'conversion'].includes(String(record(record(m.meta).elevenLabs).capability)))
      .map(m => record(record(m.meta).elevenLabs) as unknown as ElevenModel);
    const rows: ElevenModel[] = supported.map(model => ({ ...model, voices: voices.status === 'fulfilled' ? voices.value
      : record(record(state.models.find(m => m.vendorKey === ELEVENLABS_VENDOR && m.modelKey === model.id)?.meta).elevenLabs).voices as ElevenVoice[] | undefined }));
    if (music.status === 'fulfilled') rows.push(...music.value.map(id => ({ id, name: id, capability: 'music' as const })));
    rows.push(ELEVEN_STEMS_MODEL);
    const unsupported = models.status === 'fulfilled' ? models.value.unsupported : [];
    if (models.status === 'rejected' && voices.status === 'rejected' && (music.status === 'rejected' || !music.value.length))
      return { ok: false, updated: 0, voices: 0, unsupported, message: warnings.join(' ') };
    mutateCatalog(tx => {
      // Refresh discovers options; only the user opts new models into the canvas.
      upsertElevenModels(tx, state, rows, false);
      const vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR)!;
      tx.upsertVendor({ key: vendor.key, meta: { ...record(vendor.meta), elevenLabsRefreshedAt: new Date().toISOString(), unsupportedModels: unsupported } });
    });
    const count = voices.status === 'fulfilled' ? voices.value.length : 0;
    return { ok: true, updated: rows.length, voices: count, unsupported,
      message: uiText('refreshedModelsAndVoices', { value1: rows.length, value2: count, value3: unsupported.length ? `另有 ${unsupported.length} 个远端模型尚未适配：${unsupported.join('、')}。` : '', value4: warnings.join(' ') }) };
  } catch (error) {
    return { ok: false, updated: 0, voices: 0, unsupported: [], message: error instanceof Error ? error.message : uiText('couldNotRefreshElevenlabs') };
  }
}

export async function createElevenLabsVoice(input: ElevenLabsCloneRequest): Promise<ElevenLabsCloneResult> {
  return withElevenWork(() => createVoice(input));
}

async function createVoice(input: ElevenLabsCloneRequest): Promise<ElevenLabsCloneResult> {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 100) throw new Error('请输入 1–100 字的音色名称。');
  if (!Array.isArray(input.samples) || !input.samples.length || input.samples.length > 20) throw new Error('请选择 1–20 个声音样本。');
  const form = new FormData();
  form.append('name', name);
  if (input.removeBackgroundNoise === true) form.append('remove_background_noise', 'true');
  let size = 0;
  for (const sample of input.samples) {
    if (!(sample.bytes instanceof ArrayBuffer) || !sample.bytes.byteLength || !/\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i.test(sample.name))
      throw new Error('请选择有效的音频样本。');
    size += sample.bytes.byteLength;
    if (size > 50 * 1024 * 1024) throw new Error('本次上传的声音样本总大小不能超过 50 MB。');
    const filename = sample.name.split(/[\\/]/).pop() || 'sample.wav';
    form.append('files', new Blob([sample.bytes], { type: /^audio\/[\w.+-]+$/.test(sample.type) ? sample.type : 'application/octet-stream' }), filename);
  }
  const key = elevenLabsCredential();
  // Some restricted keys can create voices but cannot read subscription details.
  const subscription = await jsonRequest('/v1/user/subscription', key).catch(() => null);
  const accountIssue = elevenLabsCloneAccountIssue(subscription);
  if (accountIssue) throw new Error(accountIssue);
  if (!sameElevenAccess(elevenLabsCredential(), key)) throw new Error('凭证在检查期间发生变化，请重新创建。');
  const result = record(await jsonRequest('/v1/voices/add', key, { method: 'POST', body: form }, [name, ...input.samples.map(sample => sample.name)]));
  const voiceId = typeof result.voice_id === 'string' ? result.voice_id : '';
  if (!voiceId) throw new Error('ElevenLabs 未返回音色编号，请到官网核对后再操作，以免重复创建。');
  const requiresVerification = result.requires_verification === true;
  // Creation succeeded even when the subsequent metadata read fails; never repeat the POST.
  if (refreshing) await refreshing;
  const refreshed = await refreshElevenLabsModels();
  return { voiceId, requiresVerification, message: uiText('voiceCreated', { value1: name, value2: voiceId, value3: requiresVerification ? '需要先到 ElevenLabs 官网完成声音验证。' : '', value4: refreshed.message }) };
}
