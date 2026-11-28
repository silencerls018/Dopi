import { record } from './elevenLabsSchema';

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
  insufficient_permissions: '当前 API Key 缺少权限，请检查官网密钥权限设置。',
  feature_not_available: '当前账号套餐不支持此功能，请到官网检查权限。',
  subscription_required: '当前账号需要支持此功能的付费套餐。',
  insufficient_credits: '当前账号可用额度不足，请到官网检查额度。',
  voice_already_exists: '同名音色已存在，请先检查音色列表。',
};

export function elevenLabsHttpError(status: number, body: unknown, secrets: readonly string[] = []): string {
  const detail = record(record(body).detail);
  const clean = (value: unknown) => {
    if (typeof value !== 'string') return '';
    let text = value;
    for (const secret of secrets.filter(Boolean)) text = text.split(secret).join('[已隐藏]');
    return text.replace(/\b(?:sk|xi)[-_][\w-]{12,}/gi, '[已隐藏]')
      .replace(/[a-z]:\\[^\s"'<>]+/gi, '[本地路径]')
      .replace(/[\p{Cc}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  };
  const rawCode = detail.code || detail.status;
  const code = typeof rawCode === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(rawCode) && !secrets.includes(rawCode) ? rawCode : '';
  const fallback = status === 400 || status === 422 ? '请求被拒绝，请检查样本、参数和账号音色名额。'
    : status === 401 ? '密钥无效或缺少读取权限。' : status === 403 ? '当前密钥或账号没有此功能的权限。'
      : status === 429 ? '请求过于频繁，请稍后重试。' : '服务暂时不可用，请稍后重试。';
  const message = clean(detail.message);
  return `ElevenLabs HTTP ${status}${code ? `（${code}）` : ''}：${hints[code] || fallback}${message ? ` 官方原因：${message}` : ''}`;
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
