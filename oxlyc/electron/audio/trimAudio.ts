import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectDirById, sanitizeName } from '../projects/repository'
import { moveAssetFile, type LocalAssetRecord } from '../assets/projectAssetStore'
import { patchAudioClassifications } from '../assets/audioClassifications'
import { broadcastAssetsUpdated } from '../assets/assetEvents'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { probeMediaMetadata } from '../export/mediaProbe'
import { resolveFfmpegPath } from '../export/ffmpegPath'
// This resolver handles local project URLs and bounded remote downloads for any media type.
import { resolveVideoLocalPath as resolveMediaLocalPath } from '../video/extractVideoFrame'
import { runFfmpegProcess } from '../video/runFfmpegProcess'
import { DEFAULT_TRIM_AUDIO_TAG, type AudioTrimInput, type AudioTrimResult } from './audioTrimContract'

export async function trimAudio(input: AudioTrimInput, signal?: AbortSignal): Promise<AudioTrimResult> {
  if (!input || typeof input.projectId !== 'string' || typeof input.sourceUrl !== 'string'
    || !/^(oxlyc-local:\/\/|https?:\/\/)/i.test(input.sourceUrl)
    || typeof input.name !== 'string' || !input.name.trim()) throw new Error('Invalid audio trim source')
  const { startSeconds: start, endSeconds: end, projectId } = input
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < .01 - 1e-9) throw new Error('Invalid audio trim range')
  const projectRoot = projectDirById(projectId)
  if (!projectRoot) throw new Error('Project not found')
  const assertActive = () => {
    signal?.throwIfAborted()
    if (projectDirById(projectId) !== projectRoot || !fs.existsSync(projectRoot)) throw new Error('Project no longer available')
  }
  assertActive()
  const ffmpeg = resolveFfmpegPath()
  if (!ffmpeg) throw new Error('FFmpeg unavailable')
  const source = await resolveMediaLocalPath(input.sourceUrl, projectId)
  let temporary = '', published: LocalAssetRecord | undefined
  try {
    assertActive()
    const metadata = await probeMediaMetadata(source.filePath)
    const duration = metadata.durationSeconds
    if (!metadata.hasAudio || !duration || !Number.isFinite(duration)) throw new Error('Cannot read audio duration')
    if (start >= duration || end > duration + .05) throw new Error('Trim range exceeds audio duration')
    const length = Math.min(end, duration) - start
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-trim-'))
    const output = path.join(temporary, 'trim.wav')
    // Decode to PCM for accurate boundaries, preserving sample rate and channel count.
    // Float PCM avoids another lossy encode and preserves floating-point source samples.
    await runFfmpegProcess(ffmpeg, ['-v', 'error', '-nostdin', '-y', '-ss', String(start), '-i', source.filePath,
      '-t', String(length), '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-c:a', 'pcm_f32le', '-rf64', 'auto', output],
    (_code, stderr) => new Error(`Audio trim failed: ${stderr.slice(-1000)}`), { signal, timeoutMs: 180_000 })
    assertActive()
    const result = await probeMediaMetadata(output)
    if (result.kind !== 'audio' || !result.durationSeconds || Math.abs(result.durationSeconds - length) > .05) {
      throw new Error('Trimmed audio verification failed')
    }
    assertActive()
    const name = `${sanitizeName(input.name.trim(), 'audio').slice(0, 100)}.wav`
    // Library-only output: never mutate a source node or insert into the storyboard.
    published = moveAssetFile(projectId, output, name, 'audio/wav', {
      kind: 'imported', source: 'audio-trim', trimStartSeconds: start, trimEndSeconds: Math.min(end, duration),
    }) as LocalAssetRecord
    // Match the library's URL identity: a stable media key for managed projects, a path for older ones.
    const target = parseOxlycLocalAssetUrl(published.data.url)
    if (target?.projectId !== projectId) throw new Error('Invalid trimmed audio location')
    const tag = input.audioTag === 'music' || input.audioTag === 'sound' ? input.audioTag : DEFAULT_TRIM_AUDIO_TAG
    patchAudioClassifications({ projectId, updates: { [target.relativePath]: tag } })
    broadcastAssetsUpdated(projectId)
    return { url: published.data.url, name: published.name, durationSeconds: result.durationSeconds }
  } catch (error) {
    // Only roll back the file created by this call, never its source or other assets.
    if (published) {
      fs.rmSync(published.data.absolutePath, { force: true })
      fs.rmSync(`${published.data.absolutePath}.meta`, { force: true })
      broadcastAssetsUpdated(projectId)
    }
    throw error
  } finally {
    source.cleanup()
    if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith('oxlyc-audio-trim-')) {
      fs.rmSync(temporary, { recursive: true, force: true })
    }
  }
}
