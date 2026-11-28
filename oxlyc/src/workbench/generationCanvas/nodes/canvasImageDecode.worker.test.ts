import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const scope = globalThis as unknown as { onmessage: (event: { data: unknown }) => void }
const send = vi.fn()
const bitmap = (width: number, height: number) => ({ width, height, close: vi.fn() }) as unknown as ImageBitmap
const request = () => scope.onmessage({ data: { kind: 'decode', id: 1, url: 'local://image', width: 512, credentials: 'same-origin' } })

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('onmessage', undefined)
  vi.stubGlobal('postMessage', send)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['static-image'], { type: 'image/png' }))))
  await import('./canvasImageDecode.worker')
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('canvas image worker output ownership', () => {
  it('retains original dimensions while transferring only the resized preview', async () => {
    const original = bitmap(4000, 3000), preview = bitmap(512, 384)
    const decode = vi.fn().mockResolvedValueOnce(original).mockResolvedValueOnce(preview)
    vi.stubGlobal('createImageBitmap', decode)
    request()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(decode).toHaveBeenLastCalledWith(original, { resizeWidth: 512, resizeHeight: 384, resizeQuality: 'high' })
    expect(send).toHaveBeenCalledWith({ id: 1, bitmap: preview, naturalWidth: 4000, naturalHeight: 3000 }, [preview])
    expect(original.close).toHaveBeenCalledOnce()
    expect(preview.close).not.toHaveBeenCalled()
  })

  it('does not allocate a resized bitmap when cancelled during original decoding', async () => {
    let finish!: (image: ImageBitmap) => void
    const decode = vi.fn(() => new Promise<ImageBitmap>((resolve) => { finish = resolve }))
    vi.stubGlobal('createImageBitmap', decode)
    request()
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
    scope.onmessage({ data: { kind: 'cancel', id: 1 } })
    const original = bitmap(4000, 3000)
    finish(original)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(decode).toHaveBeenCalledOnce()
    expect(original.close).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][0]).toMatchObject({ id: 1, error: expect.any(String) })
  })

  it('preserves the native fallback for animated image formats', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['GIF89a'], { type: 'image/gif' }))))
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    request()
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ id: 1, error: 'Native image format' }))
    expect(decode).not.toHaveBeenCalled()
  })
})
