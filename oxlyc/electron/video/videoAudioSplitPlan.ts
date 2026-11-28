import type { MediaProbeMetadata } from '../export/mediaProbe'
import type { SplitAudioTrack } from './videoAudioSplitContract'

export class VideoAudioSplitError extends Error {
  constructor(public code: 'no_audio' | 'unsupported_video' | 'processing_failed', message: string) { super(message) }
}

export function planVideoAudioSplit(meta: MediaProbeMetadata, track: SplitAudioTrack) {
  const duration = meta.durationSeconds || 0
  if (meta.kind !== 'video' || duration <= 0) throw new VideoAudioSplitError('processing_failed', '无法读取有效的视频时长。')
  const video = meta.videoCodec === 'h264' ? { ext: 'mp4', mime: 'video/mp4' }
    : ['vp8', 'vp9', 'av1'].includes(meta.videoCodec || '') ? { ext: 'webm', mime: 'video/webm' } : null
  if (!video) throw new VideoAudioSplitError('unsupported_video', `暂不支持直接分离 ${meta.videoCodec || '未知'} 视频编码，请先转换为 MP4 / H.264 或 WebM。`)
  const offset = (track.startTime || 0) - (meta.videoStartTime || 0)
  // Delayed/short soundtracks need actual silence, not two independently reset timestamps.
  const alignAudio = Math.abs(offset) > 0.001 || (track.durationSeconds !== undefined && Math.abs(track.durationSeconds - duration) > 0.05)
  const audio = !alignAudio && track.codec === 'aac' ? { ext: 'm4a', mime: 'audio/mp4', copy: true }
    : !alignAudio && track.codec === 'mp3' ? { ext: 'mp3', mime: 'audio/mpeg', copy: true }
    : !alignAudio && ['opus', 'vorbis'].includes(track.codec) ? { ext: 'ogg', mime: 'audio/ogg', copy: true }
    : { ext: 'wav', mime: 'audio/wav', copy: false }
  return { video, audio, duration, offset, alignAudio }
}

export function videoAudioSplitArgs(input: string, videoPath: string, audioPath: string,
  track: SplitAudioTrack, plan: ReturnType<typeof planVideoAudioSplit>, output: 'video' | 'audio'): string[] {
  const audioArgs = plan.audio.copy ? ['-c:a', 'copy'] : ['-c:a', 'pcm_f32le']
  if (plan.alignAudio) {
    const filters = ['asetpts=PTS-STARTPTS']
    if (plan.offset > 0) filters.push(`adelay=${Array(Math.max(1, track.channels || 2)).fill((plan.offset * 1000).toFixed(3)).join('|')}`)
    if (plan.offset < 0) filters.push(`atrim=start=${-plan.offset}`, 'asetpts=PTS-STARTPTS')
    filters.push('apad')
    audioArgs.push('-af', filters.join(','), '-t', String(plan.duration))
  }
  return ['-nostdin', '-y', '-v', 'error', '-i', input, ...(output === 'video' ? [
    '-map', '0:v:0', '-c:v', 'copy', '-an', '-sn', '-dn', ...(plan.video.ext === 'mp4' ? ['-movflags', '+faststart'] : []), videoPath,
  ] : ['-map', `0:${track.index}`, '-vn', '-sn', '-dn', ...audioArgs, audioPath])]
}
