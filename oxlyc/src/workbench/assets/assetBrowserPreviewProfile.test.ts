import { expect, it } from 'vitest'
import { assetBrowserPreviewProfile } from './assetBrowserPreviewProfile'
it('selects the smallest adequate discrete size, including high-density displays', () => {
  expect(assetBrowserPreviewProfile(72, 1)).toBe('thumbnail')
  expect(assetBrowserPreviewProfile(96, 1)).toBe('thumbnail')
  expect(assetBrowserPreviewProfile(72, 2)).toBe('browser')
  expect(assetBrowserPreviewProfile(160, 1)).toBe('browser')
  expect(assetBrowserPreviewProfile(160, 2)).toBe('browserLarge')
  expect(assetBrowserPreviewProfile(256, 1)).toBe('browser')
  expect(assetBrowserPreviewProfile(257, 1)).toBe('browserLarge')
  expect(assetBrowserPreviewProfile(160, NaN)).toBe('browser')
  expect(assetBrowserPreviewProfile(320, 2)).toBe('canvas')
})
