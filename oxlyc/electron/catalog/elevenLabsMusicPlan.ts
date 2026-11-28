import { record } from './elevenLabsSchema';

export type MusicEditMode = 'reference_music' | 'inpaint';

/** Milliseconds throughout: validate before the paid upload, and reuse on the server request. */
export function buildElevenMusicPlan(mode: MusicEditMode, params: Record<string, unknown>, prompt: string, sourceMs: number, songId: string) {
  const start = Math.round(Number(params.audio_start_seconds ?? 0) * 1000);
  const end = Math.round(Number(params.audio_end_seconds ?? Math.min(sourceMs / 1000, 30)) * 1000);
  if (!Number.isFinite(sourceMs) || sourceMs < 50 || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > sourceMs || end <= start)
    throw new Error('请选择有效的音频起止时间，选区不能超出原音频。');
  if (mode === 'reference_music' && (end - start < 50 || end - start > 30000)) throw new Error('参考 demo 片段必须为 0.05–30 秒。');
  if (mode === 'inpaint' && (end - start < 3000 || sourceMs > 600000 || (start > 0 && start < 50) || (end < sourceMs && sourceMs - end < 50)))
    throw new Error('局部重绘选区至少 3 秒；原曲最长 10 分钟，保留片段至少 0.05 秒。');
  const total = mode === 'inpaint' ? end - start : Number(params.music_length_ms ?? 30000);
  if (!Number.isInteger(total) || total < 3000 || total > 600000) throw new Error('配乐长度必须为 3 秒–10 分钟。');
  const lyrics = String(params.music_lyrics ?? '').trim();
  if (lyrics.length > 6132 || lyrics.split('\n').length > 30 || lyrics.split('\n').some(line => line.length > 200))
    throw new Error('歌词 / 段落指令最多 30 行，每行最多 200 字，总长最多 6132 字。');
  const styles = prompt.split(/[,，;；\n]+/).map(v => v.trim()).filter(Boolean);
  if (!styles.length || styles.length > 50 || prompt.length > 4100) throw new Error('请填写音乐风格描述（最多 4100 字、50 项风格，逗号分隔）。');
  // Evenly split long sections so no trailing generation chunk falls below 3 seconds.
  const count = Math.ceil(total / 120000), length = Math.floor(total / count);
  const chunks: Record<string, unknown>[] = [];
  if (mode === 'inpaint' && start > 0) chunks.push({ song_id: songId, range: { start_ms: 0, end_ms: start } });
  for (let i = 0; i < count; i++) chunks.push({
    text: i === 0 ? lyrics : '', duration_ms: i === count - 1 ? total - length * i : length,
    positive_styles: styles, negative_styles: [], context_adherence: 'high',
    ...(mode === 'reference_music' && i === 0 ? {
      conditioning_ref: { song_id: songId, range: { start_ms: start, end_ms: end } },
      condition_strength: ['low', 'medium', 'high', 'xhigh'].includes(String(params.condition_strength)) ? params.condition_strength : 'medium',
    } : {}),
  });
  if (mode === 'inpaint' && end < sourceMs) chunks.push({ song_id: songId, range: { start_ms: end, end_ms: sourceMs } });
  return { chunks };
}

export function elevenAudioMode(extras: unknown, fallback: string): string {
  return String(record(record(extras).archetype).modeId || fallback);
}
