export type VoiceCloneSample = { id: string; name: string; url: string; file?: File }

/** Official IVC guidance is a recommendation, not a documented hard minimum. */
export function voiceCloneDurationAdvice(durations: readonly (number | null)[]) {
  const known = durations.filter((n): n is number => n !== null && Number.isFinite(n) && n > 0)
  const total = known.reduce((sum, n) => sum + n, 0)
  const incomplete = known.length !== durations.length
  const warning = incomplete || total < 60 || total > 180
  const message = incomplete ? '部分样本无法读取时长。请确认录音可播放；官网建议总计 1–2 分钟。'
    : total < 60 ? `样本共 ${total.toFixed(1)} 秒，低于官网推荐的 1–2 分钟，克隆可能不稳定。可补充样本，或仍然创建。`
    : total > 180 ? `样本共 ${total.toFixed(1)} 秒。官网建议 1–2 分钟；超过 3 分钟通常无明显收益，可能降低稳定性。`
    : `样本共 ${total.toFixed(1)} 秒。时长已达到建议范围，请确认只有同一位说话人、无背景音乐和明显混响。`
  return { total, warning, message }
}

export async function readVoiceCloneSample(sample: VoiceCloneSample) {
  const response = sample.file ? null : await fetch(sample.url, { credentials: 'omit', signal: AbortSignal.timeout(30000) })
  if (response && !response.ok) throw new Error(`无法读取样本「${sample.name}」。请重新上传音频。`)
  const blob = sample.file || await response!.blob()
  if (!blob.size || blob.size > 50 * 1024 * 1024) throw new Error('单个样本必须非空，且不超过 50 MB。')
  const ext = ({ 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/aac': 'aac' } as Record<string, string>)[blob.type]
  const name = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i.test(sample.name) ? sample.name : `sample.${ext || 'wav'}`
  return { name, type: blob.type, bytes: await blob.arrayBuffer() }
}
