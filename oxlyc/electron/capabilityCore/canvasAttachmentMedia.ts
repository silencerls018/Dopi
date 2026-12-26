import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { probeMediaMetadata, type MediaProbeMetadata } from '../export/mediaProbe'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { ensureExecutable } from '../export/ensureExecutable'
import { runFfmpegProcess } from '../video/runFfmpegProcess'

export type AttachmentImage = { bytes: Buffer; width: number; height: number }
export async function resizeAttachmentImage(bytes: Buffer): Promise<AttachmentImage> {
  const { nativeImage } = await import('electron')
  let image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) throw new Error('图片格式无法解码，请转换为 PNG、JPEG 或 WebP 后重新附加')
  const size = image.getSize()
  if (Math.max(size.width, size.height) > 1600) image = image.resize({
    ...(size.width >= size.height ? { width: 1600 } : { height: 1600 }), quality: 'good',
  })
  const jpeg = image.toJPEG(82)
  if (jpeg.length > 4 * 1024 * 1024) throw new Error('图片预览超过读取上限，请缩小后重新附加')
  return { bytes: jpeg, ...image.getSize() }
}

function runProbe(command: string, args: string[], signal: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }> {
  signal.throwIfAborted()
  ensureExecutable(command)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true })
    let stdout = '', stderr = '', tooLarge = false
    const abort = () => { child.kill() }
    signal.addEventListener('abort', abort, { once: true })
    child.stdout?.on('data', chunk => {
      stdout += String(chunk)
      if (stdout.length > 1024 * 1024) { tooLarge = true; child.kill() }
    })
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000) })
    const cleanup = () => signal.removeEventListener('abort', abort)
    child.on('error', error => { cleanup(); reject(error) })
    child.on('close', code => {
      cleanup()
      if (signal.aborted) reject(signal.reason)
      else if (tooLarge) reject(new Error('视频元数据过大'))
      else resolve({ code, stdout, stderr })
    })
  })
}

// Only local self-contained video containers, never playlists, protocols or arbitrary demuxers.
export const localVideoInputs = ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,ogg,flv,asf,h264,hevc']

export async function probeAttachmentVideo(filePath: string, signal: AbortSignal): Promise<MediaProbeMetadata> {
  // Preview verification reads a single JPEG. Never let image2 expand a user's path as a sequence.
  const inputs = /\.jpe?g$/iu.test(filePath) ? ['-protocol_whitelist', 'file', '-f', 'jpeg_pipe'] : localVideoInputs
  return probeMediaMetadata(filePath, { runProcess: (command, args) => runProbe(command, [...inputs, ...args], signal) })
}

/** Temporary preview only: never imports frames as project assets or changes the canvas. */
export async function sampleAttachmentVideo(filePath: string, timeSeconds: number, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-chat-frame-'))
  const output = path.join(directory, 'frame.jpg')
  try {
    await runFfmpegProcess(resolveFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      ...localVideoInputs, '-ss', String(timeSeconds), '-i', filePath, '-frames:v', '1', '-an',
      '-vf', 'scale=w=min(1600\\,iw):h=min(1600\\,ih):force_original_aspect_ratio=decrease', '-q:v', '3', output],
    (_code, stderr) => new Error(`视频抽帧失败：${stderr}`), { signal, timeoutMs: 20_000 })
    signal.throwIfAborted()
    const stat = await fs.stat(output)
    if (stat.size > 4 * 1024 * 1024) throw new Error('视频帧超过预览大小上限')
    return await fs.readFile(output, { signal })
  } finally {
    // The only removed paths were created by this call beneath the OS temp directory.
    await fs.rm(output, { force: true }).catch(() => {})
    await fs.rmdir(directory).catch(() => {})
  }
}
