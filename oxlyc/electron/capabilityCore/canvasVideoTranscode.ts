import os from 'node:os'
import fs from 'node:fs/promises'
import path from 'node:path'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import type { MediaProbeMetadata } from '../export/mediaProbe'
import { runFfmpegProcess } from '../video/runFfmpegProcess'
import { CANVAS_ATTACHMENT_VIDEO_MAX_BYTES } from '../shared/canvasAttachments'
import type { CanvasVideoInput } from '../shared/canvasVideoTool'
import type { CanvasVideoRequest } from '../shared/canvasVideoRequest'
import { localVideoInputs, probeAttachmentVideo } from './canvasAttachmentMedia'

type VideoInfo = MediaProbeMetadata & { width: number; height: number; durationSeconds: number }
type PreparedVideo = { file: string; bytes: number; originalBytes: number; info: VideoInfo; limit?: number }
export class CanvasVideoError extends Error {}

async function inspect(file: string, signal: AbortSignal): Promise<VideoInfo> {
  const info = await probeAttachmentVideo(file, signal)
  const { width, height, durationSeconds } = info
  if (info.kind !== 'video' || !width || !height || !durationSeconds || durationSeconds <= 0)
    throw new CanvasVideoError('需要可读取时长和尺寸的完整视频。')
  return { ...info, width, height, durationSeconds }
}

function plan(input: CanvasVideoInput, request: CanvasVideoRequest, info: VideoInfo, originalBytes: number) {
  const start = input.startSeconds ?? 0
  const end = Math.min(input.endSeconds ?? info.durationSeconds, info.durationSeconds)
  if (start >= end || input.endSeconds && input.endSeconds > info.durationSeconds + 0.1)
    throw new CanvasVideoError('保留时段超出视频，或结束时间不晚于起点。请按原片秒数指定起止位置。')
  if (request.clip && !start && input.endSeconds === undefined)
    throw new CanvasVideoError('截取视频时请传 startSeconds 或 endSeconds，不能省略要保留的时段。')
  if (!request.clip && (start > 0 || end < info.durationSeconds))
    throw new CanvasVideoError('本轮未要求截短视频，不能通过删减片段来压缩文件。')
  if (request.resize && !request.compress && !input.maxWidth && !input.maxHeight)
    throw new CanvasVideoError('缩放视频时请传 maxWidth 或 maxHeight，指定需要的画面尺寸。')
  if (input.mute && !request.silent)
    throw new CanvasVideoError('本轮未要求静音，请保留原音轨。')
  const duration = end - start
  const tracks = request.silent || !info.hasAudio ? 0 : Math.max(info.audioTracks?.length || 0, 1)
  const target = input.maxSizeMB === undefined ? request.ceiling : Math.min(request.ceiling ?? Infinity, Math.floor(input.maxSizeMB * 1e6))
  const compress = request.compress || target !== undefined
  // Budget conservatively for mux overhead. A size request never authorizes removing audio or truncating the tail.
  const limit = compress ? Math.min(originalBytes - 1, target ?? Math.floor(originalBytes * 0.75)) : undefined
  const kbps = limit === undefined ? Infinity : Math.floor(limit * 8 / duration / 1000 * 0.90)
  const audioKbps = Math.max(32, Math.min(160, Math.floor(kbps * 0.18 / Math.max(1, tracks))))
  const videoKbps = Math.min(40_000, kbps - tracks * audioKbps)
  if (compress && videoKbps < 20)
    throw new CanvasVideoError('在保留时长和音轨的条件下目标大小过小，请适当提高文件大小上限。')
  const width = input.maxWidth ?? info.width
  const height = input.maxHeight ?? info.height
  // Use decoded dimensions for portrait videos with a rotation matrix. Never upscale.
  const factor = 'min(1,min(' + (input.maxWidth ? width + '/iw' : '1') + ',' + (input.maxHeight ? height + '/ih' : '1') + '))'
  const filter = "scale=w='max(2,trunc(iw*" + factor + "/2)*2)':h='max(2,trunc(ih*" + factor + "/2)*2)'"
  return { start, duration, tracks, limit, audioKbps, videoKbps, filter }
}

function assertComplete(before: VideoInfo, after: VideoInfo, expected: ReturnType<typeof plan>, input: CanvasVideoInput) {
  const tolerance = Math.max(0.1, 1.5 / (before.fps || 24))
  if (after.videoCodec !== 'h264' || !after.formatName?.split(',').includes('mp4') ||
      Math.abs(after.durationSeconds - expected.duration) > tolerance ||
      (after.audioTracks?.length ?? (after.hasAudio ? 1 : 0)) !== expected.tracks ||
      (input.maxHeight && after.height > input.maxHeight) || (input.maxWidth && after.width > input.maxWidth))
    throw new CanvasVideoError('视频输出未通过时长、画面尺寸或音轨检查，原文件已保留。')
}

export async function transcodeCanvasVideo<T>(
  source: string, input: CanvasVideoInput, request: CanvasVideoRequest, abort: AbortSignal,
  deliver: (prepared: PreparedVideo, signal: AbortSignal) => Promise<T>,
) {
  abort.throwIfAborted()
  const timeout = AbortSignal.timeout(8 * 60_000)
  const signal = AbortSignal.any([abort, timeout])
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-video-')).catch(error => {
    throw new CanvasVideoError('无法创建视频临时目录，请检查可用空间和写入权限。', { cause: error })
  })
  const file = path.join(temp, 'output.mp4')
  try {
    const stat = await fs.stat(source)
    if (!stat.isFile() || stat.size <= 0 || stat.size > CANVAS_ATTACHMENT_VIDEO_MAX_BYTES)
      throw new CanvasVideoError('本次只能处理 256 MiB 以内的非空视频。')
    const ffmpeg = resolveFfmpegPath()
    if (!ffmpeg) throw new CanvasVideoError('本地视频处理组件不可用，请检查 Dopi 安装。')
    const before = await inspect(source, signal)
    const job = plan(input, request, before, stat.size)
    let rate = job.videoKbps
    for (let round = 0; round < 3; round++) {
      signal.throwIfAborted()
      const rateArgs = job.limit === undefined ? ['-crf', '19'] :
        ['-b:v', rate + 'k', '-maxrate', Math.ceil(rate * 1.3) + 'k', '-bufsize', rate * 2 + 'k']
      const audioArgs = job.tracks ? ['-map', '0:a?', '-c:a', 'aac', '-b:a', job.audioKbps + 'k'] : ['-an']
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-xerror', '-filter_threads', '2',
        ...localVideoInputs, '-threads', '4', '-ss', String(job.start), '-i', source, '-t', String(job.duration),
        '-map', '0:V:0', ...audioArgs, '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', job.filter, '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', ...rateArgs,
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-fs', String(CANVAS_ATTACHMENT_VIDEO_MAX_BYTES + 1), file]
      await runFfmpegProcess(ffmpeg, args, () => new CanvasVideoError('视频转码失败，请检查源文件能否完整播放。'), { signal })
      const bytes = (await fs.stat(file)).size
      if (!bytes || bytes > CANVAS_ATTACHMENT_VIDEO_MAX_BYTES) throw new CanvasVideoError('转码结果为空或超过 256 MiB，未交付不完整视频。')
      if (job.limit !== undefined && bytes > job.limit) {
        rate = Math.floor(rate * job.limit / bytes * 0.85)
        if (rate < 20) break
        await fs.unlink(file)
        continue
      }
      const info = await inspect(file, signal)
      assertComplete(before, info, job, input)
      signal.throwIfAborted()
      return await deliver({ file, bytes, originalBytes: stat.size, info, limit: job.limit }, signal)
    }
    throw new CanvasVideoError('未达到文件大小要求，原片未改动。可降低分辨率或提高大小上限。')
  } catch (error) {
    if (abort.aborted) throw new CanvasVideoError('已停止视频处理。')
    if (timeout.aborted) throw new CanvasVideoError('视频处理超时，原件已保留。')
    if (error instanceof CanvasVideoError) throw error
    throw new CanvasVideoError('视频处理失败，请检查附件、项目写入权限和可用空间。', { cause: error })
  } finally {
    await fs.rm(file, { force: true }).catch(() => {})
    await fs.rmdir(temp).catch(() => {})
  }
}
