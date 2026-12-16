import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createProject } from '../runtime'
import * as assetStore from '../assets/projectAssetStore'
import * as projects from '../projects/repository'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { probeMediaMetadata } from '../export/mediaProbe'
import { acknowledgeVideoAudioSplit, cancelVideoAudioSplit, chooseVideoAudioSplitTrack, listVideoAudioSplits, startVideoAudioSplit, videoAudioSplitEvents } from './videoAudioSplit'
import { runFfmpegProcess } from './runFfmpegProcess'
import type { VideoAudioSplitJob } from './videoAudioSplitContract'

let temp = '', projectId = ''
vi.mock('electron', () => ({ app: { getPath: () => temp, getAppPath: () => process.cwd() } }))
const require = createRequire(import.meta.url)
const ffmpeg = (require('@ffmpeg-installer/ffmpeg') as { path: string }).path
const files: Record<string, string> = {}
function run(args: string[]): string {
  const result = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  if (result.status !== 0) throw new Error(result.stderr || String(result.error))
  return result.stdout.trim()
}
const hash = (file: string, stream: string) => run(['-i', file, '-map', stream, '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'])
const fileHash = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
function start(file: string, canvasId = crypto.randomUUID()) {
  return startVideoAudioSplit({ requestId: crypto.randomUUID(), projectId, canvasId, sceneName: '1-1',
    sourceNodeId: 'source', sourceResultId: file, sourceUrl: file })
}
async function settled(job: VideoAudioSplitJob) {
  let current = job
  await vi.waitFor(() => {
    current = listVideoAudioSplits(job).find(row => row.requestId === job.requestId)!
    expect(current.state).not.toBe('running')
  }, { timeout: 15000, interval: 30 })
  return current
}
function local(job: VideoAudioSplitJob, kind: 'video' | 'audio') {
  return absolutePathFromLocalAssetUrl(job[kind]!.url, projectId)!
}
beforeAll(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-av-split-test-'))
  projectId = (createProject({ rootPath: path.join(temp, 'project'), name: 'Split test', payload: {} }) as { id: string }).id
  const image = ['-f', 'lavfi', '-i', 'testsrc=size=192x108:rate=25']
  const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000']
  for (const [name, ext] of [['normal', 'mp4'], ['silent', 'mp4'], ['multi', 'mp4'], ['delayed', 'mkv'], ['webm', 'webm']]) files[name] = path.join(temp, `${name}.${ext}`)
  run([...image, ...sound, '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', files.normal])
  run(['-i', files.normal, '-map', '0:v', '-c', 'copy', files.silent])
  run([...image, ...sound, '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-map', '0:v', '-map', '1:a', '-map', '2:a',
    '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=zho', files.multi])
  run([...image, '-itsoffset', '0.25', ...sound, '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', files.delayed])
  run([...image, ...sound, '-t', '1', '-c:v', 'libvpx', '-c:a', 'libopus', files.webm])
}, 60_000)
afterEach(() => vi.restoreAllMocks())
afterAll(() => {
  if (temp && path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith('oxlyc-av-split-test-')) fs.rmSync(temp, { recursive: true, force: true })
})

describe('real local video/audio separation', () => {
  it('copies H.264/AAC packets without changing the original and persists recoverable paired assets', async () => {
    const changed = vi.fn()
    videoAudioSplitEvents.once('changed', changed)
    const original = fileHash(files.normal)
    const initial = start(files.normal)
    const scope = { projectId, canvasId: initial.canvasId }
    expect(changed).toHaveBeenCalledWith(scope)
    videoAudioSplitEvents.once('changed', changed)
    const duplicate = startVideoAudioSplit({ ...initial, requestId: crypto.randomUUID() })
    expect(duplicate.requestId).toBe(initial.requestId)
    const job = await settled(initial)
    expect(job.state, job.error).toBe('success')
    expect(changed).toHaveBeenNthCalledWith(2, scope)
    expect(await probeMediaMetadata(local(job, 'video'))).toMatchObject({ kind: 'video', hasAudio: false, width: 192, height: 108 })
    expect(await probeMediaMetadata(local(job, 'audio'))).toMatchObject({ kind: 'audio', hasAudio: true })
    expect(hash(local(job, 'video'), '0:v')).toBe(hash(files.normal, '0:v'))
    expect(hash(local(job, 'audio'), '0:a')).toBe(hash(files.normal, '0:a'))
    expect(fileHash(files.normal)).toBe(original)
    expect(listVideoAudioSplits({ ...job, canvasId: 'other' })).toEqual([])
    videoAudioSplitEvents.once('changed', changed)
    acknowledgeVideoAudioSplit(job)
    expect(changed).toHaveBeenNthCalledWith(3, scope)
    expect(listVideoAudioSplits(job)).toEqual([])
    expect(fs.existsSync(local(job, 'video'))).toBe(true)
  })
  it('rejects silent input without publishing either result', async () => {
    const job = await settled(start(files.silent))
    expect(job).toMatchObject({ state: 'failed', errorCode: 'no_audio' })
    expect(job.video).toBeUndefined(); expect(job.audio).toBeUndefined()
  })
  it('requires an explicit track for multi-audio and extracts the selected track', async () => {
    let job = await settled(start(files.multi))
    expect(job.state).toBe('choosing')
    expect(job.tracks?.map(track => track.language)).toEqual(['eng', 'zho'])
    expect(() => chooseVideoAudioSplitTrack({ ...job, audioTrackIndex: 99 })).toThrow()
    job = await settled(chooseVideoAudioSplitTrack({ ...job, audioTrackIndex: job.tracks![1].index }))
    expect(job.state, job.error).toBe('success')
    expect(hash(local(job, 'audio'), '0:a')).toBe(hash(files.multi, '0:a:1'))
  })
  it('supports WebM and preserves video packets', async () => {
    const job = await settled(start(files.webm))
    expect(job.state, job.error).toBe('success')
    expect(job.video?.contentType).toBe('video/webm')
    expect(hash(local(job, 'video'), '0:v')).toBe(hash(files.webm, '0:v'))
  })
  it('pads a delayed soundtrack so both outputs begin at the video origin', async () => {
    const job = await settled(start(files.delayed))
    expect(job.state, job.error).toBe('success')
    expect(job.audio?.contentType).toBe('audio/wav')
    expect(job.audio?.durationSeconds).toBeCloseTo(job.video!.durationSeconds, 2)
    const decoded = spawnSync(ffmpeg, ['-v', 'error', '-i', local(job, 'audio'), '-f', 'f32le', '-acodec', 'pcm_f32le', '-'], { windowsHide: true }).stdout
    expect(decoded.subarray(0, 48000 * 4 * 0.2).every(byte => byte === 0)).toBe(true)
    expect(decoded.subarray(48000 * 4 * 0.3, 48000 * 4 * 0.6).some(byte => byte !== 0)).toBe(true)
  })
  it('rolls back the first asset if writing the second fails', async () => {
    const real = assetStore.moveAssetFile
    let firstPath = ''
    vi.spyOn(assetStore, 'moveAssetFile').mockImplementationOnce((...args) => {
      const record = real(...args) as assetStore.LocalAssetRecord; firstPath = record.data.absolutePath; return record
    }).mockImplementationOnce(() => { throw new Error('simulated disk full') })
    const job = await settled(start(files.normal))
    expect(job.state).toBe('failed')
    expect(firstPath).not.toBe('')
    expect(fs.existsSync(firstPath)).toBe(false)
    expect(fs.existsSync(`${firstPath}.meta`)).toBe(false)
    expect(job.video).toBeUndefined(); expect(job.audio).toBeUndefined()
  })
  it('cancels queued and choosing jobs without creating files', async () => {
    const job = start(files.normal)
    expect(cancelVideoAudioSplit(job).state).toBe('cancelled')
    await vi.waitFor(() => expect(listVideoAudioSplits(job)[0].state).toBe('cancelled'))
    const choosing = await settled(start(files.multi))
    expect(cancelVideoAudioSplit(choosing).state).toBe('cancelled')
    expect(listVideoAudioSplits(choosing)[0].audio).toBeUndefined()
  })
  it('actually terminates a running FFmpeg process when cancelled', async () => {
    const abort = new AbortController()
    const running = runFfmpegProcess(ffmpeg, ['-re', '-f', 'lavfi', '-i', 'sine=frequency=440', '-f', 'null', '-'],
      (_code, stderr) => new Error(stderr), { signal: abort.signal, timeoutMs: 5000 })
    const timer = setTimeout(() => abort.abort(), 150)
    await expect(running).rejects.toThrow('Cancelled')
    clearTimeout(timer)
  })
  it('follows a renamed owning canvas when publishing the two assets', async () => {
    let job = await settled(start(files.multi))
    const project = projects.readProject(projectId)!
    vi.spyOn(projects, 'readProject').mockReturnValue({ ...project, payload: {
      generationCanvases: [{ id: job.canvasId, name: 'renamed-scene' }],
    } })
    job = await settled(chooseVideoAudioSplitTrack({ ...job, audioTrackIndex: job.tracks![0].index }))
    expect(job.state, job.error).toBe('success')
    expect(local(job, 'video')).toContain(`${path.sep}renamed-scene${path.sep}`)
    expect(local(job, 'audio')).toContain(`${path.sep}renamed-scene${path.sep}`)
  })
  it('does not recreate a canvas deleted during a pending operation', async () => {
    let job = await settled(start(files.multi))
    const project = projects.readProject(projectId)!
    vi.spyOn(projects, 'readProject').mockReturnValue({ ...project, payload: { generationCanvases: [{ id: 'other', name: 'other' }] } })
    const publish = vi.spyOn(assetStore, 'moveAssetFile')
    job = await settled(chooseVideoAudioSplitTrack({ ...job, audioTrackIndex: job.tracks![0].index }))
    expect(job.state).toBe('failed')
    expect(job.error).toContain('原画布已删除')
    expect(publish).not.toHaveBeenCalled()
  })
})
