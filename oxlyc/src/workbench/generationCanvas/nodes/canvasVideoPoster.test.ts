import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasImageBitmapCache } from './canvasImageBitmapCache'
import { canvasVideoPosterKey, rememberCanvasVideoPoster } from './canvasVideoPoster'

vi.mock('./canvasImageBitmapCache', () => ({ canvasImageBitmapCache: { generation: vi.fn(() => 0), hasCached: vi.fn(() => false), remember: vi.fn() } }))
const video = () => ({ videoWidth: 640, videoHeight: 360, readyState: 2 }) as HTMLVideoElement
const draw = vi.fn()
beforeEach(() => vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: draw }) }) }))
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); vi.mocked(canvasImageBitmapCache.hasCached).mockReturnValue(false); vi.mocked(canvasImageBitmapCache.generation).mockReturnValue(0) })

describe('canvas video poster capture', () => {
  it('captures a bounded already decoded frame and retains original dimensions', async () => {
    const bitmap = { width: 384, height: 216, close: vi.fn() } as unknown as ImageBitmap
    const capture = vi.fn(async () => bitmap)
    vi.stubGlobal('createImageBitmap', capture)
    const element = video()
    await rememberCanvasVideoPoster('video-a', element)
    expect(draw).toHaveBeenCalledWith(element, 0, 0, 384, 216)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(canvasImageBitmapCache.remember).toHaveBeenCalledWith(canvasVideoPosterKey('video-a'), 384, { bitmap, naturalWidth: 640, naturalHeight: 360 }, 'same-origin', 0)
  })

  it('shares simultaneous captures and skips a poster already retained in the bitmap cache', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 384, height: 216 })))
    const first = rememberCanvasVideoPoster('shared', video())
    const second = rememberCanvasVideoPoster('shared', video())
    expect(second).toBe(first)
    await first
    expect(createImageBitmap).toHaveBeenCalledTimes(1)
    vi.mocked(canvasImageBitmapCache.hasCached).mockReturnValue(true)
    await rememberCanvasVideoPoster('shared', video())
    expect(createImageBitmap).toHaveBeenCalledTimes(1)
  })

  it('does not capture unavailable frames or surface a native capture failure', async () => {
    const capture = vi.fn(async () => { throw new Error('unsupported video capture') })
    vi.stubGlobal('createImageBitmap', capture)
    await rememberCanvasVideoPoster('empty', { ...video(), readyState: 1 } as HTMLVideoElement)
    expect(capture).not.toHaveBeenCalled()
    await expect(rememberCanvasVideoPoster('unsupported', video(), 'include')).resolves.toBeUndefined()
    expect(canvasImageBitmapCache.remember).not.toHaveBeenCalled()
  })

  it('keeps old poster captures separate from a reopened project and passes their original generation', async () => {
    const finish: Array<(bitmap: ImageBitmap) => void> = []
    vi.stubGlobal('createImageBitmap', vi.fn(() => new Promise<ImageBitmap>((resolve) => finish.push(resolve))))
    const first = rememberCanvasVideoPoster('same-url', video())
    vi.mocked(canvasImageBitmapCache.generation).mockReturnValue(1)
    const reopened = rememberCanvasVideoPoster('same-url', video())
    expect(reopened).not.toBe(first)
    await Promise.resolve()
    const old = { close: vi.fn() } as unknown as ImageBitmap
    const fresh = { close: vi.fn() } as unknown as ImageBitmap
    finish[0](old); finish[1](fresh)
    await Promise.all([first, reopened])
    expect(canvasImageBitmapCache.remember).toHaveBeenCalledWith(canvasVideoPosterKey('same-url'), 384, { bitmap: old, naturalWidth: 640, naturalHeight: 360 }, 'same-origin', 0)
    expect(canvasImageBitmapCache.remember).toHaveBeenCalledWith(canvasVideoPosterKey('same-url'), 384, { bitmap: fresh, naturalWidth: 640, naturalHeight: 360 }, 'same-origin', 1)
  })
})
