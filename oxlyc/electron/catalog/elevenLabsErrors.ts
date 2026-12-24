import { record } from './elevenLabsSchema';
import { uiText } from '../i18n/uiText';

// ElevenLabs may report a missing scope as "unauthorized" (HTTP 401).
// Only display recognized permission names, never provider-supplied text as a setting or URL.
const permissions = new Map([
  ['models_read', 'Models → Read'],
  ['user_read', 'User → Read'],
  ['music_generation', 'Music'],
  ['text_to_speech', 'Text to Speech'],
  ['speech_to_speech', 'Speech to Speech'],
  ['speech_to_text', 'Speech to Text'],
]);

export function elevenPermissionName(scope: string): string | undefined {
  if (scope === 'voices_read') return 'Voices → Read';
  if (scope === 'voices_write') return 'Voices → Write';
  return permissions.get(scope);
}

export function elevenLabsPermissionHint(detail: Record<string, unknown>): string {
  const message = typeof detail.message === 'string' ? detail.message : '';
  const match = /\b(?:missing|requires?)\s+(?:the\s+)?(?:following\s+)?permission\s*[:=]?\s*['"\x60]?([a-z][a-z0-9_]*)\b/i.exec(message);
  const scope = match?.[1].toLowerCase();
  if (scope === 'voices_write') return uiText('elevenVoicesWriteRequired');
  if (scope === 'voices_read') return uiText('elevenVoicesReadRequired');
  const setting = scope && permissions.get(scope);
  if (setting) return uiText('elevenScopeRequired', { setting, scope });
  if (match || [detail.code, detail.status].some(code => code === 'insufficient_permissions' || code === 'missing_permissions'))
    return uiText('elevenPermissionRequired');
  return '';
}

// Official error contract: detail.code (current), detail.status (legacy), detail.message.
// https://elevenlabs.io/docs/eleven-api/resources/errors
const hints: Record<string, string> = {
  voice_limit_reached: '音色名额已满，请先到 ElevenLabs 官网管理已有音色或调整套餐，再创建。',
  too_many_voices: '音色名额已满，请先到 ElevenLabs 官网管理已有音色或调整套餐，再创建。',
  invalid_audio: '声音样本无效或已损坏，请确认可播放并重新导出音频。',
  invalid_audio_format: '声音样本格式不受支持，请重新导出为 MP3 或 WAV。',
  invalid_file_type: '声音样本文件类型不受支持，请重新导出为 MP3 或 WAV。',
  audio_too_short: '声音样本过短，请补充更长的清晰单人人声。',
  audio_too_long: '声音样本超过接口允许时长，请裁剪后再上传。',
  request_too_large: '上传样本超过接口允许大小，请压缩或减少样本。',
  invalid_api_key: 'API Key 无效，请检查 ElevenLabs 接入设置。',
  feature_not_available: '当前账号套餐不支持此功能，请到官网检查权限。',
  subscription_required: '当前账号需要支持此功能的付费套餐。',
  insufficient_credits: '当前账号可用额度不足，请到官网检查额度。',
  quota_exceeded: '额度不足，请检查账号和密钥的用量限制。',
  payment_required: '账号付款或可用额度受限，请检查账单。',
  tier_subscription_required: '当前套餐未开放此功能，请检查 API 套餐。',
  voice_not_found: '目标音色不存在，请刷新音色列表。',
  music_copyright_violation: '版权检查未通过，被拒绝的音乐上传仍可能按官方规则收费。',
  voice_already_exists: '同名音色已存在，请先检查音色列表。',
};

type GenerationErrorContext = { requestId: string | null; stage?: 'music_upload' | 'music_generate' };
export function elevenLabsHttpError(status: number, body: unknown, secrets: readonly string[] = [], generation?: GenerationErrorContext): string {
  const detail = record(record(body).detail);
  const clean = (value: unknown) => {
    if (typeof value !== 'string') return '';
    let text = value;
    for (const secret of secrets.filter(Boolean)) text = text.split(secret).join('[已隐藏]');
    return text.replace(/\b(?:sk|xi)[-_][\w-]{12,}/gi, '[已隐藏]')
      .replace(/\b(?:bearer|xi-api-key|authorization|api[_ -]?key)[\s"':=]+[\w.-]{12,}/gi, '[已隐藏]')
      .replace(/https?:\/\/[^\s"'<>]+|[\w.+-]+@[\w.-]+\.\w+/gi, '[已隐藏]')
      .replace(/[a-z]:\\[^\s"'<>]+/gi, '[本地路径]')
      .replace(/[\p{Cc}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  };
  const code = [detail.code, detail.status].find((value): value is string =>
    typeof value === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(value) && !/^(sk|xi)_/.test(value) && !secrets.includes(value)) || '';
  const fallback = status === 400 || status === 422 ? (generation ? '参数或素材未通过检查，请核对格式、选区与账号权限。' : '请求被拒绝，请检查样本、参数和账号音色名额。')
    : status === 401 ? uiText('elevenAuthFailed') : status === 403 ? '当前密钥或账号没有此功能的权限。'
      : status === 429 ? '请求过于频繁，请稍后重试。' : '服务暂时不可用，请稍后重试。';
  const prefix = `ElevenLabs HTTP ${status}${code ? `（${code}）` : ''}：`;
  const permission = elevenLabsPermissionHint(detail);
  const id = [detail.request_id, generation?.requestId].find(value => typeof value === 'string' &&
    /^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(value) && !secrets.includes(value));
  const ticket = id ? ' Request ID: ' + id : '';
  const message = permission ? '' : clean(detail.message);
  const stage = generation?.stage;
  const stageHint = status !== 400 && status !== 422 ? '' :
    stage === 'music_upload' ? '音乐素材上传被拒绝，未进入生成。请先核对请求记录，避免重复上传。' :
    stage === 'music_generate' ? '音乐生成请求被拒绝，请核对提示词或编曲方案。' : '';
  const hint = permission || (Object.hasOwn(hints, code) ? hints[code] : stageHint || fallback);
  return prefix + (stage ? '[' + stage + '] ' : '') + hint + (message ? ' 官方原因：' + message : '') + ticket;
}

/** Optional read-only preflight. Missing fields/permissions must not disable voice creation. */
export function elevenLabsCloneAccountIssue(value: unknown): string | null {
  const data = record(value);
  if (data.can_use_instant_voice_cloning === false) return '当前 ElevenLabs 账号未开通即时声音克隆，请到官网检查套餐权限。';
  const used = data.voice_slots_used, limit = data.voice_limit;
  if (typeof used === 'number' && typeof limit === 'number' && Number.isFinite(used) && Number.isFinite(limit) && limit >= 0 && used >= limit)
    return `ElevenLabs 音色名额已满（${used} / ${limit}）。本次未上传样本。请先到官网管理已有音色或调整套餐，再创建。`;
  return null;
}
