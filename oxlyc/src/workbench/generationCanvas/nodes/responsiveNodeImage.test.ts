import { describe, expect, it } from 'vitest'
import { canUseResponsiveImagePreview } from './responsiveNodeImage'

describe('canUseResponsiveImagePreview', () => {
  it('never switches a localized image back to a provider URL at any zoom', () => {
    for (const fullSrc of ['oxlyc-local://asset/project/scene/image.png', 'file:///C:/image.png', 'blob:local-image']) {
      for (const previewSrc of ['https://libtv-res.liblib.art/image.png', '//cdn.example/image.png']) {
        for (const zoom of [0.01, 0.25, 1, 4]) {
          expect(canUseResponsiveImagePreview({ fullSrc, previewSrc, zoom, displayWidth: 340 })).toBe(false)
        }
      }
    }
  })

  it('preserves previews for remote-only results', () => {
    expect(canUseResponsiveImagePreview({ fullSrc: 'https://cdn.example/full.png', previewSrc: 'https://cdn.example/small.webp', zoom: 0.25, displayWidth: 340 })).toBe(true)
  })
  it('uses a distinct preview only while the node is small on screen', () => {
    const common = {
      fullSrc: 'oxlyc-local://asset/full.png',
      previewSrc: 'oxlyc-local://asset/preview.png',
      displayWidth: 320,
      devicePixelRatio: 2,
    }
    expect(canUseResponsiveImagePreview({ ...common, zoom: 0.5 })).toBe(true)
    expect(canUseResponsiveImagePreview({ ...common, zoom: 1 })).toBe(false)
  })

  it('never treats the full image alias as a real thumbnail', () => {
    expect(
      canUseResponsiveImagePreview({
        fullSrc: 'oxlyc-local://asset/image.png',
        previewSrc: 'oxlyc-local://asset/image.png',
        displayWidth: 300,
        zoom: 0.25,
      }),
    ).toBe(false)
  })

  it('falls back to the full image when display width is unknown', () => {
    expect(
      canUseResponsiveImagePreview({
        fullSrc: 'full.png',
        previewSrc: 'preview.png',
        zoom: 0.25,
      }),
    ).toBe(false)
  })
})
