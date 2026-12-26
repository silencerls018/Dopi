import { describe, it, expect } from 'vitest'
import { computeMediaMetaPatch } from './nodeSizing'

describe('computeMediaMetaPatch 媒体回填', () => {
  it('fits the node to an incoming portrait image and settles after one update', () => {
    const input = { resultType: 'image', meta: {}, currentSize: { width: 340, height: 280 }, width: 1080, height: 1920 }
    const patch = computeMediaMetaPatch(input)!
    expect(patch.size).toEqual({ width: 292.5, height: 520 })
    expect(computeMediaMetaPatch({ ...input, currentSize: patch.size, meta: patch.meta })).toBeNull()
  })

  it('updates image metadata without changing a manually sized preview', () => {
    const patch = computeMediaMetaPatch({
      resultType: 'image', meta: { userResized: true }, currentSize: { width: 340, height: 280 }, width: 1080, height: 1920,
    })
    expect(patch?.size).toBeUndefined()
    expect(patch?.meta.previewHeight).toBe(280)
  })

  it('measures a new landscape character image once and leaves measured older projects alone', () => {
    const input = {
      resultType: 'image', presentation: { kind: 'image' as const, categoryId: 'cast' },
      meta: { ratio: '9:16' }, currentSize: { width: 340, height: 280 }, width: 1920, height: 1080,
    }
    const patch = computeMediaMetaPatch(input)!
    expect(patch.size).toEqual({ width: 288, height: 162 })
    expect(patch.meta).toMatchObject({ ratio: '9:16', imageWidth: 1920, imageHeight: 1080, previewHeight: 162 })
    expect(computeMediaMetaPatch({ ...input, meta: patch.meta, currentSize: patch.size })).toBeNull()
    expect(computeMediaMetaPatch({ ...input, meta: { ...patch.meta, previewHeight: 112.5 } })).toBeNull()
    expect(computeMediaMetaPatch({ ...input, meta: { userResized: true } })?.size).toBeUndefined()
  })

  it('uses the same portrait frame for video while preserving real video metadata and manual edits', () => {
    const input = {
      resultType: 'video', meta: {}, currentSize: { width: 420, height: 340 },
      width: 720, height: 1280, durationSeconds: 7.25,
    }
    const patch = computeMediaMetaPatch(input)!
    expect(patch.size).toEqual({ width: 292.5, height: 520 })
    expect(patch.meta).toMatchObject({ videoWidth: 720, videoHeight: 1280, videoDuration: 7.25, previewHeight: 520 })
    expect(computeMediaMetaPatch({ ...input, meta: patch.meta })).toBeNull()
    const manual = computeMediaMetaPatch({ ...input, meta: { userResized: true, previewHeight: 322 } })
    expect(manual?.size).toBeUndefined()
    expect(manual?.meta.previewHeight).toBe(322)
  })

  it('keeps the existing size boundaries when split tile metadata arrives', () => {
    const patch = computeMediaMetaPatch({
      resultType: 'image', meta: { source: 'image-grid-split-2x2' },
      currentSize: { width: 340, height: 604 }, width: 1080, height: 1920,
    })
    expect(patch?.size).toEqual({ width: 340, height: 520 })
    expect(patch?.meta.previewHeight).toBe(520)
  })

  it('视频 loadedmetadata 把真实时长写进 meta.videoDuration（修「拖入视频一律 5 秒」的 catch-all）', () => {
    const patch = computeMediaMetaPatch({
      resultType: 'video',
      meta: {},
      currentSize: { width: 0, height: 0 },
      width: 1920,
      height: 1080,
      durationSeconds: 12.34,
    })
    expect(patch?.meta.videoDuration).toBe(12.34)
    expect(patch?.meta.videoWidth).toBe(1920)
  })

  it('图片不写 videoDuration（时长仅视频概念）', () => {
    const patch = computeMediaMetaPatch({
      resultType: 'image',
      meta: {},
      currentSize: { width: 0, height: 0 },
      width: 800,
      height: 600,
      durationSeconds: 9,
    })
    expect(patch?.meta.videoDuration).toBeUndefined()
    expect(patch?.meta.imageWidth).toBe(800)
  })

  it('W/H 与时长都没变 → null（不发空 update）', () => {
    const meta = { videoWidth: 1920, videoHeight: 1080, videoDuration: 12, userResized: true }
    const patch = computeMediaMetaPatch({
      resultType: 'video',
      meta,
      currentSize: { width: 480, height: 270 },
      width: 1920,
      height: 1080,
      durationSeconds: 12,
    })
    expect(patch).toBeNull()
  })
})
