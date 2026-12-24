import { sameElevenAccess } from './elevenAccess';
import { uiText } from '../i18n/uiText'
import { elevenLabsCredential } from './elevenLabsCatalog';
import { mutateCatalog, readCatalog } from './catalogStore';
import { elevenLabsJsonRequest, listElevenLabsVoices } from './elevenLabsRemote';
import { parseElevenVoices, record, type ElevenLabsVoiceLibrary, type ElevenLabsDeleteVoiceRequest } from './elevenLabsSchema';

export async function getElevenLabsVoiceLibrary(): Promise<ElevenLabsVoiceLibrary> {
  const key = elevenLabsCredential();
  const [voices, account] = await Promise.all([listElevenLabsVoices(key), elevenLabsJsonRequest('/v1/user/subscription', key).catch(() => null)]);
  if (!sameElevenAccess(elevenLabsCredential(), key)) throw new Error('凭证在读取期间发生变化，请刷新音色列表。');
  const subscription = record(account);
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  return { voices, slotsUsed: number(subscription.voice_slots_used), voiceLimit: number(subscription.voice_limit),
    ...(!account ? { warning: '无法读取账号名额；音色列表仍可使用，请在官网检查套餐或密钥读取权限。' } : {}) };
}

export async function deleteElevenLabsVoice(input: ElevenLabsDeleteVoiceRequest): Promise<{ voiceId: string; message: string }> {
  if (input?.confirmed !== true || !/^[\w-]{1,100}$/.test(input.voiceId || '') || typeof input.name !== 'string') throw new Error('请先选择音色并确认删除。');
  const key = elevenLabsCredential();
  const path = `/v1/voices/${encodeURIComponent(input.voiceId)}`;
  const current = parseElevenVoices({ voices: [await elevenLabsJsonRequest(path, key)] })[0];
  if (!current || current.id !== input.voiceId || current.name !== input.name) throw new Error('音色信息已变化，请刷新列表后重新确认删除。');
  if (!['cloned', 'generated', 'professional'].includes(current.category)) throw new Error('此音色不支持从这里删除。');
  if (!sameElevenAccess(elevenLabsCredential(), key)) throw new Error('凭证在确认期间发生变化，请刷新列表后重新确认删除。');
  const result = await elevenLabsJsonRequest(path, key, { method: 'DELETE' }, [input.name]);
  if (result !== null && record(result).status !== 'ok') throw new Error('删除结果未确认，请先刷新音色列表核对。');
  let warning = '';
  try {
    if (!sameElevenAccess(elevenLabsCredential(), key)) throw new Error('account changed');
    const state = readCatalog();
    mutateCatalog(tx => {
      for (const model of state.models.filter(model => model.vendorKey === 'elevenlabs')) {
        const meta = record(model.meta), spec = record(meta.elevenLabs);
        const deleted = Array.isArray(spec.deletedVoiceIds) ? spec.deletedVoiceIds : [];
        const voices = Array.isArray(spec.voices) ? spec.voices.filter(voice => record(voice).id !== input.voiceId) : [];
        tx.upsertModel({ ...model, meta: { ...meta, elevenLabs: { ...spec, voices, deletedVoiceIds: [...new Set([...deleted, input.voiceId])] } } });
      }
    });
  } catch { warning = ' 本地音色目录未更新，请刷新模型与音色。'; }
  return { voiceId: input.voiceId, message: uiText('voiceDeletedExistingAudioFilesArePreservedSelect', { value1: input.name, value2: warning }) };
}
