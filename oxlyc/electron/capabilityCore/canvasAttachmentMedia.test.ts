import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { expect, it } from 'vitest'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { runFfmpegProcess } from '../video/runFfmpegProcess'
import { probeAttachmentVideo, sampleAttachmentVideo } from './canvasAttachmentMedia'

it('probes and extracts an actual bounded JPEG frame from a synthetic local video using bundled tools', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-frame-test-'))
  const input = path.join(directory, 'synthetic.mp4'), signal = new AbortController().signal
  try {
    await runFfmpegProcess(resolveFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi',
      '-i', 'color=c=blue:s=1920x1080:r=2', '-t', '1', '-pix_fmt', 'yuv420p', input], (_code, stderr) => new Error(stderr), { timeoutMs: 15000 })
    const metadata = await probeAttachmentVideo(input, signal)
    expect(metadata).toMatchObject({ kind: 'video', width: 1920, height: 1080, hasAudio: false })
    const bytes = await sampleAttachmentVideo(input, 0, signal)
    expect(bytes.subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(bytes.length).toBeLessThan(4 * 1024 * 1024)
    const frame = path.join(directory, 'frame.jpg'); await fs.writeFile(frame, bytes)
    const frameMetadata = await probeAttachmentVideo(frame, signal)
    expect(frameMetadata.width).toBe(1600); expect(frameMetadata.height).toBe(900)
    const cancelled = new AbortController(); cancelled.abort(new Error('cancelled'))
    await expect(sampleAttachmentVideo(input, 0, cancelled.signal)).rejects.toThrow('cancelled')
  } finally { await fs.rm(directory, { recursive: true, force: true }) }
}, 25000)
