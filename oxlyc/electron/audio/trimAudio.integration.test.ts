import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createProject } from '../runtime'
import * as assets from '../assets/projectAssetStore'
import * as projects from '../projects/repository'
import * as processRunner from '../video/runFfmpegProcess'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { organizeMedia } from '../assets/managedMedia'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { getAudioClassifications } from '../assets/audioClassifications'
import * as classifications from '../assets/audioClassifications'
import { probeMediaMetadata } from '../export/mediaProbe'
import { joinAudio } from './joinAudio'
import { trimAudio } from './trimAudio'
import type { AudioTrimInput } from './audioTrimContract'

let temporary = '', projectId = '', source: assets.LocalAssetRecord, mp3: assets.LocalAssetRecord
vi.mock('electron', () => ({ app: { getPath: () => temporary, getAppPath: () => process.cwd() } }))
const require = createRequire(import.meta.url)
const ffmpeg = (require('@ffmpeg-installer/ffmpeg') as { path: string }).path
function run(args: string[]): Buffer {
  const result = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(result.stderr?.toString() || String(result.error))
  return result.stdout
}
const decode = (file: string) => run(['-i', file, '-map', '0:a:0', '-f', 'f32le', '-acodec', 'pcm_f32le', '-'])
const hash = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
function input(overrides: Partial<AudioTrimInput> = {}): AudioTrimInput {
  return { requestId: crypto.randomUUID(), projectId, sourceUrl: source.data.url, name: 'take.dialogue.v2（裁剪）',
    startSeconds: .375, endSeconds: 1.625, ...overrides }
}
beforeAll(() => {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-trim-test-'))
  projectId = (createProject({ rootPath: path.join(temporary, 'project'), name: 'Trim test', payload: {} }) as { id: string }).id
  const wavFile = path.join(temporary, 'source.wav')
  run(['-f', 'lavfi', '-i', 'aevalsrc=0.6*sin(2*PI*220*t)*(t/3)|0.4*sin(2*PI*330*t):s=48000:d=3', '-c:a', 'pcm_s24le', wavFile])
  const compressed = path.join(temporary, 'source.mp3')
  run(['-i', wavFile, '-c:a', 'libmp3lame', compressed])
  source = assets.moveAssetFile(projectId, wavFile, 'source.wav', 'audio/wav', { kind: 'imported' }) as assets.LocalAssetRecord
  mp3 = assets.moveAssetFile(projectId, compressed, 'source.mp3', 'audio/mpeg', { kind: 'imported' }) as assets.LocalAssetRecord
}, 30000)
afterEach(() => vi.restoreAllMocks())
afterAll(() => {
  if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith('oxlyc-audio-trim-test-')) {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
})

describe('real audio trimming', () => {
  it('files a trim of unclassified audio under voice while preserving PCM samples, both channels, source and graph', async () => {
    const original = hash(source.data.absolutePath)
    const before = projects.readProject(projectId)!.payload
    const result = await trimAudio(input())
    const file = absolutePathFromLocalAssetUrl(result.url, projectId)!
    expect(file).not.toBe(source.data.absolutePath)
    const meta = await probeMediaMetadata(file)
    expect(meta).toMatchObject({ kind: 'audio', channels: 2, sampleRate: 48000, audioCodec: 'pcm_f32le' })
    expect(result.durationSeconds).toBeCloseTo(1.25, 4)
    expect(decode(file).equals(decode(source.data.absolutePath).subarray(.375 * 48000 * 8, 1.625 * 48000 * 8))).toBe(true)
    expect(result.name).toBe('take.dialogue.v2（裁剪）.wav')
    expect(hash(source.data.absolutePath)).toBe(original)
    expect(projects.readProject(projectId)!.payload).toEqual(before)
    const relative = path.relative(projects.projectDirById(projectId)!, file).replaceAll('\\', '/')
    expect(parseOxlycLocalAssetUrl(result.url)).toEqual({ projectId, relativePath: relative })
    expect(getAudioClassifications({ projectId })[relative]).toBe('voice')
    expect(getAudioClassifications({ projectId })).not.toHaveProperty([parseOxlycLocalAssetUrl(source.data.url)!.relativePath])
  })
  it('saves a named voice clip when the project is only discoverable by its manifest', async () => {
    const id = crypto.randomUUID()
    const root = path.join(temporary, 'rediscovered')
    fs.mkdirSync(path.join(root, '.oxlyc'), { recursive: true })
    fs.writeFileSync(path.join(root, '.oxlyc', 'project.json'), JSON.stringify({ id, version: 2, name: '试音', createdAt: 1, updatedAt: 1, payload: {} }))
    fs.copyFileSync(source.data.absolutePath, path.join(root, 'source.wav'))
    vi.stubEnv('OXLYC_PROJECTS_DIR', temporary)
    try {
      const result = await trimAudio(input({ projectId: id, sourceUrl: `oxlyc-local://asset/${id}/source.wav`, name: '张冬曦音色' }))
      expect(path.basename(absolutePathFromLocalAssetUrl(result.url, id)!)).toBe('张冬曦音色.wav')
      expect(getAudioClassifications({ projectId: id })[parseOxlycLocalAssetUrl(result.url)!.relativePath]).toBe('voice')
      expect(hash(path.join(root, 'source.wav'))).toBe(hash(source.data.absolutePath))
    } finally { vi.unstubAllEnvs() }
  })
  it('tags a new project trim by its stable media URL even after rename and name reuse', async () => {
    const { id } = createProject({ parentPath: temporary, name: '声音测试', payload: {} })
    const root = projects.projectDirById(id)!
    const recording = assets.writeAsset(id, fs.readFileSync(source.data.absolutePath), '声音.wav', 'audio/wav', { kind: 'imported' }) as assets.LocalAssetRecord
    const clip = input({ projectId: id, sourceUrl: recording.data.url, name: '湖边 · 片段' })
    const first = await trimAudio(clip)
    const key = parseOxlycLocalAssetUrl(first.url)!.relativePath
    const file = absolutePathFromLocalAssetUrl(first.url, id)!
    const physical = path.relative(root, file).replaceAll('\\', '/')
    expect(key).toMatch(/^\.oxlyc\/media\//)
    expect(key).not.toBe(physical)
    expect(getAudioClassifications({ projectId: id })).toEqual({ [key]: 'voice' })

    const renamed = organizeMedia(root, key, '新名字', undefined)!
    expect(renamed.key).toBe(key)
    expect(renamed.relativePath).not.toBe(physical)
    const second = await trimAudio({ ...clip, requestId: crypto.randomUUID(), audioTag: 'music' })
    const secondKey = parseOxlycLocalAssetUrl(second.url)!.relativePath
    expect(absolutePathFromLocalAssetUrl(first.url, id)).toBe(path.join(root, renamed.relativePath))
    expect(absolutePathFromLocalAssetUrl(second.url, id)).toBe(file)
    expect(secondKey).not.toBe(key)
    expect(getAudioClassifications({ projectId: id })).toEqual({ [key]: 'voice', [secondKey]: 'music' })
  })
  it('joins mixed-format clips in the requested order without changing either source', async () => {
    const mono = path.join(temporary, 'mono.mp3')
    run(['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=22050:duration=0.8', '-c:a', 'libmp3lame', mono])
    const other = assets.moveAssetFile(projectId, mono, 'tone.mp3', 'audio/mpeg', { kind: 'imported' }) as assets.LocalAssetRecord
    const before = [other, source].map(item => hash(item.data.absolutePath))
    const result = await joinAudio({ projectId, name: '连续对白', sourceUrls: [other.data.url, source.data.url] })
    const output = absolutePathFromLocalAssetUrl(result.url, projectId)!
    const normalized = run(['-i', other.data.absolutePath, '-map', '0:a:0', '-ar', '48000', '-ac', '2', '-f', 'f32le', '-'])
    expect(decode(output).equals(Buffer.concat([normalized, decode(source.data.absolutePath)]))).toBe(true)
    expect(result.name).toBe('连续对白.wav')
    expect([other, source].map(item => hash(item.data.absolutePath))).toEqual(before)
  })
  it('does not publish a partial join if a later source is missing', async () => {
    const publish = vi.spyOn(assets, 'moveAssetFile')
    await expect(joinAudio({ projectId, name: 'missing', sourceUrls: [source.data.url, source.data.url + '-missing'] })).rejects.toThrow()
    expect(publish).not.toHaveBeenCalled()
  })
  it('decodes compressed audio and creates a unique asset on repeated saves', async () => {
    const original = hash(mp3.data.absolutePath)
    const first = await trimAudio(input({ sourceUrl: mp3.data.url }))
    const second = await trimAudio(input({ sourceUrl: mp3.data.url }))
    expect(first.url).not.toBe(second.url)
    expect(first.durationSeconds).toBeCloseTo(1.25, 3)
    expect(second.durationSeconds).toBeCloseTo(1.25, 3)
    expect(hash(mp3.data.absolutePath)).toBe(original)
  })
  it.each([[NaN, 1], [-1, 1], [2, 1], [1, 1], [0, Infinity], [0, 3.5], [3, 4]])('rejects invalid range %s to %s without publishing', async (startSeconds, endSeconds) => {
    const publish = vi.spyOn(assets, 'moveAssetFile')
    await expect(trimAudio(input({ startSeconds, endSeconds }))).rejects.toThrow()
    expect(publish).not.toHaveBeenCalled()
  })
  it('rejects a source URL belonging to a different project', async () => {
    const foreign = (createProject({ rootPath: path.join(temporary, 'foreign'), name: 'Foreign', payload: {} }) as { id: string }).id
    await expect(trimAudio(input({ projectId: foreign }))).rejects.toThrow()
  })
  it('cancels during processing and removes temporary output without publishing', async () => {
    const abort = new AbortController(), original = processRunner.runFfmpegProcess
    let output = ''
    vi.spyOn(processRunner, 'runFfmpegProcess').mockImplementation(async (...args) => {
      output = args[1].at(-1)!
      await original(...args)
      abort.abort()
    })
    const publish = vi.spyOn(assets, 'moveAssetFile')
    await expect(trimAudio(input(), abort.signal)).rejects.toThrow()
    expect(publish).not.toHaveBeenCalled()
    expect(fs.existsSync(path.dirname(output))).toBe(false)
    expect(fs.existsSync(source.data.absolutePath)).toBe(true)
  })
  it('does not publish if its owning project disappears during processing', async () => {
    const original = processRunner.runFfmpegProcess
    vi.spyOn(processRunner, 'runFfmpegProcess').mockImplementation(async (...args) => {
      await original(...args)
      vi.spyOn(projects, 'projectDirById').mockReturnValue(null)
    })
    const publish = vi.spyOn(assets, 'moveAssetFile')
    await expect(trimAudio(input())).rejects.toThrow('Project no longer available')
    expect(publish).not.toHaveBeenCalled()
  })
  it('leaves the source intact and cleans up after an asset write fails', async () => {
    const originalHash = hash(source.data.absolutePath)
    let temporaryOutput = ''
    vi.spyOn(assets, 'moveAssetFile').mockImplementation((_id, file) => { temporaryOutput = file; throw new Error('disk full') })
    await expect(trimAudio(input())).rejects.toThrow('disk full')
    expect(fs.existsSync(temporaryOutput)).toBe(false)
    expect(hash(source.data.absolutePath)).toBe(originalHash)
  })
  it('rolls back its output if preserving classification fails', async () => {
    const original = assets.moveAssetFile
    let output = ''
    vi.spyOn(assets, 'moveAssetFile').mockImplementation((...args) => {
      const result = original(...args) as assets.LocalAssetRecord
      output = result.data.absolutePath
      return result
    })
    vi.spyOn(classifications, 'patchAudioClassifications').mockImplementation(() => { throw new Error('tag write failed') })
    await expect(trimAudio(input())).rejects.toThrow('tag write failed')
    expect(output).not.toBe('')
    expect(fs.existsSync(output)).toBe(false)
    expect(fs.existsSync(`${output}.meta`)).toBe(false)
    expect(fs.existsSync(source.data.absolutePath)).toBe(true)
  })
})
