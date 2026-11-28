import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { moveAssetFile, type LocalAssetRecord } from '../assets/projectAssetStore'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { probeMediaMetadata } from '../export/mediaProbe'
import { projectDirById, sanitizeName } from '../projects/repository'
import { resolveVideoLocalPath as resolveMediaLocalPath } from '../video/extractVideoFrame'
import { runFfmpegProcess } from '../video/runFfmpegProcess'
import type { AudioJoinInput, AudioTrimResult } from './audioTrimContract'

export async function joinAudio(input: AudioJoinInput, signal?: AbortSignal): Promise<AudioTrimResult> {
  if (!input || typeof input.projectId !== 'string' || typeof input.name !== 'string' || !input.name.trim() ||
      !Array.isArray(input.sourceUrls) || input.sourceUrls.length < 2 ||
      !input.sourceUrls.every(url => typeof url === 'string' && /^(oxlyc-local|https?):\/\//.test(url))) {
    throw new Error('请选择至少两段可读取的音频')
  }
  const root = projectDirById(input.projectId)
  if (!root) throw new Error('Project not found')
  const ffmpeg = resolveFfmpegPath()
  if (!ffmpeg) throw new Error('FFmpeg unavailable')
  const assertActive = () => {
    signal?.throwIfAborted()
    if (!fs.existsSync(root) || projectDirById(input.projectId) !== root) throw new Error('Project no longer available')
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-join-'))
  const run = (args: string[]) => runFfmpegProcess(ffmpeg, ['-v', 'error', '-nostdin', '-xerror', ...args],
    (_code, stderr) => new Error(stderr), { signal, timeoutMs: 300_000, cwd: directory })
  try {
    const parts: string[] = []
    let totalDuration = 0
    for (const url of input.sourceUrls) {
      assertActive()
      const source = await resolveMediaLocalPath(url, input.projectId)
      const name = parts.length + '.wav'
      try {
        // Normalize one clip at a time so unlike source codecs, clocks and channels concatenate cleanly.
        await run(['-i', source.filePath, '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-ar', '48000',
          '-ac', '2', '-c:a', 'pcm_f32le', '-rf64', 'auto', path.join(directory, name)])
        const clip = await probeMediaMetadata(path.join(directory, name))
        if (!clip.durationSeconds) throw new Error('音频片段为空')
        totalDuration += clip.durationSeconds
        parts.push('file ' + name)
      } finally { source.cleanup() }
    }
    const list = path.join(directory, 'parts.txt')
    const output = path.join(directory, 'joined.wav')
    fs.writeFileSync(list, parts.join('\n') + '\n')
    await run(['-f', 'concat', '-safe', '1', '-i', 'parts.txt', '-map', '0:a:0', '-c:a', 'copy', '-rf64', 'auto', output])
    const result = await probeMediaMetadata(output)
    if (result.kind !== 'audio' || !result.durationSeconds || Math.abs(result.durationSeconds - totalDuration) > .05) throw new Error('拼接后的音频无法读取')
    assertActive()
    const record = moveAssetFile(input.projectId, output, sanitizeName(input.name, 'audio').slice(0, 90) + '.wav',
      'audio/wav', { kind: 'generated', source: 'audio-join', sceneName: input.sceneName }) as LocalAssetRecord
    return { url: record.data.url, name: path.basename(record.data.absolutePath), durationSeconds: result.durationSeconds }
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
}
