import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GenerationNodeResult } from '../../model/generationCanvasTypes'
import { canvasImageBitmapCache } from '../../nodes/canvasImageBitmapCache'
import { canvasVideoPosterKey } from '../../nodes/canvasVideoPoster'
import { paintNodeThumbnail, localNodeThumbnail } from '../nodeThumbnail'

const image: GenerationNodeResult = {
  id: 'one', type: 'image', url: 'oxlyc-local://asset/film/media/full.png', createdAt: 0,
}
const video: GenerationNodeResult = { ...image, type: 'video', url: 'oxlyc-local://asset/film/media/clip.mov' }

afterEach(() => {
  canvasImageBitmapCache.clear()
  vi.restoreAllMocks()
})

describe('pet node miniatures', () => {
  it('uses existing local previews but never requests the original or a remote provider URL', () => {
    expect(localNodeThumbnail({ ...image, thumbnailUrl: image.url })).toBeUndefined()
    expect(localNodeThumbnail({ ...image, thumbnailUrl: 'https://vendor.test/original.png' })).toBeUndefined()
    expect(localNodeThumbnail({ ...image, thumbnailUrl: 'oxlyc-local://asset/film/thumb.png' })).toBe('oxlyc-local://asset/film/thumb.png')
    expect(localNodeThumbnail(video, 'oxlyc-local://preview/cached')).toBe('oxlyc-local://preview/cached')
  })

  it.each([
    [image, image.url!, 'same-origin'],
    [video, canvasVideoPosterKey(video.url!), 'include'],
  ] as const)('borrows a cached $type once and releases it after drawing', (result, key, credentials) => {
    const drawImage = vi.fn()
    const canvas = { getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement
    const bitmap = { width: 512, height: 288, close: vi.fn() } as unknown as ImageBitmap
    const request = vi.spyOn(canvasImageBitmapCache, 'acquire')
    canvasImageBitmapCache.remember(key, 512, { bitmap, naturalWidth: 1024, naturalHeight: 576 }, credentials)
    expect(paintNodeThumbnail(canvas, 'shot-1', result)).toBe(true)
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 128, 72)
    expect(request).not.toHaveBeenCalled()
    expect(canvasImageBitmapCache.stats().pinned).toBe(0)
  })

  it('uses the type icon instead of scheduling a decode on a cache miss', () => {
    const canvas = { closest: () => null } as unknown as HTMLCanvasElement
    const request = vi.spyOn(canvasImageBitmapCache, 'acquire')
    expect(paintNodeThumbnail(canvas, 'shot-1', image)).toBe(false)
    expect(paintNodeThumbnail(canvas, 'shot-1', video)).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })
})
