import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import * as childProcesses from 'node:child_process'
import * as mediaProbe from '../export/mediaProbe'

let root = ''
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, spawn: vi.fn(actual.spawn) }
})
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => path.join(root, 'settings') }))
vi.mock('../projects/repository', () => ({
  projectDirById: (id: string) => id === 'test' ? path.join(root, 'project') : null,
  resolveProjectRelativePath: (id: string, relative: string) => {
    if (id !== 'test') throw new Error('Unknown project')
    const base = path.join(root, 'project')
    const target = path.resolve(base, relative)
    if (!target.startsWith(base + path.sep)) throw new Error('Outside project')
    return target
  },
}))
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { generatePreview as requestPreview, lookupPreviews, previewCacheInfo, clearPreviewCache, previewFingerprint } from './previewCache'
import { isPreviewUnavailable, PREVIEW_SOURCE_UNAVAILABLE, type PreviewRequest } from './previewCacheContract'
import { previewDirectory, previewPathFromUrl, writePreviewSettings } from './previewCachePaths'
import { probeMediaMetadata } from '../export/mediaProbe'

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-preview-test-'))
  fs.mkdirSync(path.join(root, 'project'), { recursive: true })
  const ffmpeg = resolveFfmpegPath()
  if (!ffmpeg) throw new Error('Bundled FFmpeg required')
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=2048x1152', '-frames:v', '1', '-threads', '1', path.join(root, 'project', 'image.png')], { windowsHide: true })
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=10', '-t', '1', '-c:v', 'libx264', '-threads', '1', path.join(root, 'project', 'video.mp4')], { windowsHide: true })
}, 20000)
afterAll(() => { if (root) fs.rmSync(root, { recursive: true, force: true }) })
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

async function generatePreview(payload: PreviewRequest) {
  const result = await requestPreview(payload)
  if (isPreviewUnavailable(result)) throw new Error('Expected a readable fixture')
  return result
}

describe('preview cache with real FFmpeg', () => {
  it('creates a smaller image, reuses it and keeps the source dimensions', async () => {
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/image.png', kind: 'image' as const }
    const result = await generatePreview(payload)
    expect(result.width).toBe(2048)
    const file = previewPathFromUrl(result.url)!
    const meta = await probeMediaMetadata(file)
    expect(meta.width).toBe(1024)
    expect(meta.height).toBe(576)
    const modified = fs.statSync(file).mtimeMs
    expect(await generatePreview(payload)).toEqual(result)
    expect(fs.statSync(file).mtimeMs).toBe(modified)
    const batch = await lookupPreviews([payload, { ...payload, url: 'oxlyc-local://asset/test/video.mp4', kind: 'video' }])
    expect(batch).toEqual([result, null])
    expect((await previewCacheInfo('test')).files).toBe(1)
    expect(fs.statSync(file).mtimeMs).toBe(modified)
  })
  it('extracts one video cover with duration, never a video proxy', async () => {
    const result = await generatePreview({ projectId: 'test', url: 'oxlyc-local://asset/test/video.mp4', kind: 'video' })
    expect(result.durationSeconds).toBeCloseTo(1)
    expect(previewPathFromUrl(result.url)).toMatch(/\.png$/)
    expect((await previewCacheInfo('test')).files).toBe(2)
  })
  it('keeps the 1024px cache and creates a separate reusable 96px thumbnail', async () => {
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/image.png', kind: 'image' as const }
    const canvas = await generatePreview(payload)
    const canvasFile = previewPathFromUrl(canvas.url)!
    const canvasMtime = fs.statSync(canvasFile).mtimeMs
    const thumbnail = await generatePreview({ ...payload, profile: 'thumbnail' })
    const thumbnailFile = previewPathFromUrl(thumbnail.url)!
    expect(thumbnail.url).not.toBe(canvas.url)
    expect(thumbnail.width).toBe(2048) // Reference dimensions stay those of the source.
    const dimensions = await probeMediaMetadata(thumbnailFile)
    expect([dimensions.width, dimensions.height]).toEqual([96, 54])
    expect(fs.statSync(canvasFile).mtimeMs).toBe(canvasMtime)
    const thumbMtime = fs.statSync(thumbnailFile).mtimeMs
    expect(await lookupPreviews([payload, { ...payload, profile: 'thumbnail' }])).toEqual([canvas, thumbnail])
    expect(await generatePreview({ ...payload, profile: 'thumbnail' })).toEqual(thumbnail)
    expect(fs.statSync(thumbnailFile).mtimeMs).toBe(thumbMtime)
  })
  it('creates a thumbnail without requiring performance mode or an existing canvas preview', async () => {
    fs.copyFileSync(path.join(root, 'project', 'image.png'), path.join(root, 'project', 'uncached.png'))
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/uncached.png', kind: 'image' as const }
    const result = await generatePreview({ ...payload, profile: 'thumbnail' })
    expect((await probeMediaMetadata(previewPathFromUrl(result.url)!)).width).toBe(96)
    expect(await lookupPreviews([payload])).toEqual([null])
  })
  it('builds 256/512px browser previews once and fingerprints same-path replacements', async () => {
    const input = path.join(root, 'project', 'browser.png')
    fs.copyFileSync(path.join(root, 'project', 'image.png'), input)
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/browser.png', kind: 'image' as const }
    for (const [profile, edge] of [['browser', 256], ['browserLarge', 512]] as const) {
      const result = await generatePreview({ ...payload, profile })
      const file = previewPathFromUrl(result.url)!
      expect((await probeMediaMetadata(file)).width).toBe(edge)
      const modified = fs.statSync(file).mtimeMs
      expect(await generatePreview({ ...payload, profile })).toEqual(result)
      expect(fs.statSync(file).mtimeMs).toBe(modified)
    }
    const previous = await generatePreview({ ...payload, profile: 'browser' })
    const changed = new Date(Date.now() + 2000)
    fs.utimesSync(input, changed, changed)
    expect(await lookupPreviews([{ ...payload, profile: 'browser' }])).toEqual([null])
    expect((await generatePreview({ ...payload, profile: 'browser' })).url).not.toBe(previous.url)
  })
  it('derives thumbnails from the closest larger browser cache without probing the original', async () => {
    fs.copyFileSync(path.join(root, 'project', 'image.png'), path.join(root, 'project', 'reuse-browser.png'))
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/reuse-browser.png', kind: 'image' as const }
    await generatePreview({ ...payload, profile: 'browserLarge' })
    const browser = await generatePreview({ ...payload, profile: 'browser' })
    const spawn = vi.mocked(childProcesses.spawn), probe = vi.spyOn(mediaProbe, 'probeMediaMetadata')
    spawn.mockClear()
    const thumbnail = await generatePreview({ ...payload, profile: 'thumbnail' })
    expect(probe).not.toHaveBeenCalled()
    const args = spawn.mock.calls[0][1] as string[]
    expect(args[args.indexOf('-i') + 1]).toBe(previewPathFromUrl(browser.url))
    expect(thumbnail.width).toBe(2048)
    expect((await probeMediaMetadata(previewPathFromUrl(thumbnail.url)!)).width).toBe(96)
  })
  it('never upscales a smaller cached thumbnail to supply a browser preview', async () => {
    fs.copyFileSync(path.join(root, 'project', 'image.png'), path.join(root, 'project', 'larger-browser.png'))
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/larger-browser.png', kind: 'image' as const }
    await generatePreview({ ...payload, profile: 'thumbnail' })
    const probe = vi.spyOn(mediaProbe, 'probeMediaMetadata')
    const browser = await generatePreview({ ...payload, profile: 'browser' })
    expect(probe).toHaveBeenCalledExactlyOnceWith(path.join(root, 'project', 'larger-browser.png'))
    expect((await probeMediaMetadata(previewPathFromUrl(browser.url)!)).width).toBe(256)
  })
  it('retains source dimensions and video duration when deriving a smaller cached cover', async () => {
    fs.copyFileSync(path.join(root, 'project', 'video.mp4'), path.join(root, 'project', 'reuse-video.mp4'))
    const payload = { projectId: 'test', url: 'oxlyc-local://asset/test/reuse-video.mp4', kind: 'video' as const }
    await generatePreview({ ...payload, profile: 'browser' })
    const probe = vi.spyOn(mediaProbe, 'probeMediaMetadata')
    const thumbnail = await generatePreview({ ...payload, profile: 'thumbnail' })
    expect(probe).not.toHaveBeenCalled()
    expect(thumbnail).toMatchObject({ width: 320, height: 180 })
    expect(thumbnail.durationSeconds).toBeCloseTo(1)
    expect((await probeMediaMetadata(previewPathFromUrl(thumbnail.url)!)).width).toBe(96)
  })
  it('only clears owned previews; source media and unrelated files survive', async () => {
    fs.writeFileSync(path.join(previewDirectory('test'), 'keep.txt'), 'user data')
    const cleared = await clearPreviewCache('test')
    expect(cleared.files).toBe(0)
    expect(fs.existsSync(path.join(root, 'project', 'video.mp4'))).toBe(true)
    expect(fs.readFileSync(path.join(previewDirectory('test'), 'keep.txt'), 'utf8')).toBe('user data')
  })
  it('isolates a custom folder and serves only registered cache URLs', async () => {
    const custom = path.join(root, 'custom')
    writePreviewSettings({ directory: custom, retainOnDisable: true })
    const result = await generatePreview({ projectId: 'test', url: 'oxlyc-local://asset/test/image.png', kind: 'image' })
    expect(previewPathFromUrl(result.url)?.startsWith(path.join(custom, 'oxlyc-preview-cache') + path.sep)).toBe(true)
    expect(previewPathFromUrl('oxlyc-local://preview/../../settings/preview-cache.json')).toBeNull()
    expect((await previewCacheInfo('test')).bytes).toBeGreaterThan(0)
    expect((await clearPreviewCache('test')).bytes).toBe(0)
  })
  it('invalidates fingerprints when originals change and rejects foreign projects', async () => {
    expect(previewFingerprint('x', 2, 3, 'image')).not.toBe(previewFingerprint('x', 2, 4, 'image'))
    expect(previewFingerprint('x', 2, 3, 'image', 'thumbnail')).not.toBe(previewFingerprint('x', 2, 3, 'image'))
    expect(previewFingerprint('x', 2, 3, 'image', 'thumbnail')).not.toBe(previewFingerprint('x', 2, 4, 'image', 'thumbnail'))
    await expect(requestPreview({ projectId: 'other', url: 'oxlyc-local://asset/test/image.png', kind: 'image' })).rejects.toThrow()
  })

  it('distinguishes a missing original from a readable cache miss and a hit without extracting anything', async () => {
    const file = path.join(root, 'project', '角色 #01.png')
    fs.copyFileSync(path.join(root, 'project', 'image.png'), file)
    const source = { projectId: 'test', url: 'oxlyc-local://asset/test/' + encodeURIComponent(path.basename(file)), kind: 'image' as const }
    const hit = await generatePreview({ ...source, url: source.url + '?v=17#frame' })
    vi.mocked(childProcesses.spawn).mockClear()
    const missing = { ...source, url: 'oxlyc-local://asset/test/.oxlyc/drama-media/absent.png' }
    const uncached = { ...source, profile: 'browser' as const }
    expect(await lookupPreviews([source, missing, uncached])).toEqual([hit, PREVIEW_SOURCE_UNAVAILABLE, null])
    expect(await requestPreview(missing)).toEqual(PREVIEW_SOURCE_UNAVAILABLE)
    expect(await requestPreview({ ...source, url: source.url + '#frame' })).toEqual(hit)
    // The source may disappear between the lookup and the queued generate call.
    fs.unlinkSync(file)
    expect(await requestPreview(uncached)).toEqual(PREVIEW_SOURCE_UNAVAILABLE)
    expect(await lookupPreviews([source])).toEqual([PREVIEW_SOURCE_UNAVAILABLE])
    expect(childProcesses.spawn).not.toHaveBeenCalled()
    fs.copyFileSync(path.join(root, 'project', 'image.png'), file)
    expect(await generatePreview(uncached)).toMatchObject({ width: 2048, height: 1152 })
  })

  it('never treats untrusted paths as a reason to launch an extraction', async () => {
    const bad = ['https://example.com/p.png', 'oxlyc-local://asset/test/%2E%2E/image.png',
      'oxlyc-local://asset/other/image.png', 'oxlyc-local://asset/test/%ZZ.png']
      .map(url => ({ projectId: 'test', kind: 'image' as const, url }))
    expect(await lookupPreviews(bad)).toEqual(bad.map(() => PREVIEW_SOURCE_UNAVAILABLE))
    for (const request of bad) await expect(requestPreview(request)).rejects.toThrow()
    expect(childProcesses.spawn).not.toHaveBeenCalled()
  })

  it('still reports a real probe failure for a readable file', async () => {
    const file = path.join(root, 'project', 'broken.jpg')
    fs.writeFileSync(file, 'not a jpeg')
    vi.spyOn(mediaProbe, 'probeMediaMetadata').mockRejectedValueOnce(new Error('fixture probe error'))
    await expect(requestPreview({ projectId: 'test', url: 'oxlyc-local://asset/test/broken.jpg', kind: 'image' }))
      .rejects.toThrow('fixture probe error')
  })
})
