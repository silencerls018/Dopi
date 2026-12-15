import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  commitScreenshot, discardScreenshot, hasPendingScreenshot, previewScreenshot, setScreenshotTarget,
} from './screenshotSession'
import type { ScreenshotCommit } from '../shared/canvasScreenshot'

const owner = { projectId: 'test-a', canvasId: 'scene', token: 'first' }
const region = { sx: 24, sy: 36, sw: 110, sh: 60 }
const save = () => vi.fn((_project: string, _bytes: Buffer) => 'oxlyc-local://test/confirmed.png')

function picture() {
  const original = vi.fn(() => Buffer.from('full-screen'))
  const cropped = vi.fn(() => Buffer.from('selected-area'))
  const image = {
    isEmpty: () => false, getSize: () => ({ width: 3840, height: 2160 }),
    resize: () => ({ toDataURL: () => 'data:image/png;base64,AA==' }),
    toPNG: original,
    crop: vi.fn(() => ({ isEmpty: () => false, getSize: () => ({ width: 110, height: 60 }), toPNG: cropped })),
  }
  return { image: image as unknown as Electron.NativeImage, original, cropped }
}
function start() {
  setScreenshotTarget(owner)
  const state = picture()
  const preview = previewScreenshot(owner, state.image)
  return { ...state, preview, id: preview.id }
}

afterEach(() => setScreenshotTarget(null))

describe('screenshot privacy boundary', () => {
  it('discards the preview without encoding or persisting any original', () => {
    const { id, original, cropped } = start()
    const persist = save()
    discardScreenshot(id)
    expect(hasPendingScreenshot()).toBe(false)
    expect(() => commitScreenshot({ id, region: null }, persist)).toThrow()
    expect(original).not.toHaveBeenCalled()
    expect(cropped).not.toHaveBeenCalled()
    expect(persist).not.toHaveBeenCalled()
  })

  it('uses the full resolution for coordinates but only writes the selected pixels once', () => {
    const { image, preview, id, original } = start()
    expect(preview).toMatchObject({ token: owner.token, width: 3840, height: 2160 })
    const persist = save()
    commitScreenshot({ id, region }, persist)
    expect(image.crop).toHaveBeenCalledWith({ x: 24, y: 36, width: 110, height: 60 })
    expect(original).not.toHaveBeenCalled()
    expect(persist).toHaveBeenCalledWith('test-a', Buffer.from('selected-area'))
    expect(() => commitScreenshot({ id, region }, persist)).toThrow()
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('rejects stale requests, including after switching back to the same board', () => {
    const { id, image } = start()
    setScreenshotTarget({ ...owner, token: 'reopened' })
    expect(() => previewScreenshot(owner, image)).toThrow()
    expect(() => commitScreenshot({ id, region: null }, save())).toThrow()
    expect(hasPendingScreenshot()).toBe(false)
  })

  it('never converts bad selections or unexpected crop dimensions into a full-screen save', () => {
    const { id, original } = start()
    const persist = save()
    for (const bad of [undefined, {}, { ...region, sx: -1 }, { ...region, sw: 0 }, { ...region, sy: NaN },
      { ...region, sh: 123.4 }, { ...region, sw: 4000 }, { ...region, sw: 100 }]) {
      expect(() => commitScreenshot({ id, region: bad } as ScreenshotCommit, persist)).toThrow()
    }
    expect(original).not.toHaveBeenCalled()
    expect(persist).not.toHaveBeenCalled()
  })

  it('allows a failed save to be retried, and only explicit null saves the original', () => {
    const { id } = start()
    const persist = save()
    persist.mockImplementationOnce(() => { throw new Error('No space') })
    expect(() => commitScreenshot({ id, region: null }, persist)).toThrow('No space')
    expect(hasPendingScreenshot()).toBe(true)
    discardScreenshot('different-id')
    const result = commitScreenshot({ id, region: null }, persist)
    expect(persist).toHaveBeenLastCalledWith('test-a', Buffer.from('full-screen'))
    expect(result.url).toBe('oxlyc-local://test/confirmed.png')
    expect(hasPendingScreenshot()).toBe(false)
  })
})
