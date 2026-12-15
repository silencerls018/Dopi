import { describe, expect, it } from 'vitest'
import { resolveAssetPickerPlacement } from './assetPickerPlacement'

describe('adaptive asset picker placement', () => {
  it('opens beside the clicked add button in a vertical rail, not after its references', () => {
    expect(resolveAssetPickerPlacement({
      anchor: { top: 80, bottom: 160, left: 50, right: 130 },
      popupWidth: 336, popupHeight: 360, viewportWidth: 1200, viewportHeight: 800, preferSide: true,
    })).toEqual({ top: 80, left: 134, maxHeight: 784, placement: 'right' })
  })

  it('flips to the left of a right-hand rail and clamps a tall popup', () => {
    expect(resolveAssetPickerPlacement({
      anchor: { top: 680, bottom: 760, left: 1040, right: 1120 },
      popupWidth: 336, popupHeight: 900, viewportWidth: 1200, viewportHeight: 800, preferSide: true,
    })).toEqual({ top: 8, left: 700, maxHeight: 784, placement: 'left' })
  })

  it('falls back to vertical placement when a narrow viewport cannot fit either side', () => {
    const result = resolveAssetPickerPlacement({
      anchor: { top: 40, bottom: 120, left: 20, right: 100 },
      popupWidth: 336, popupHeight: 360, viewportWidth: 360, viewportHeight: 800, preferSide: true,
    })
    expect(result).toEqual({ top: 124, left: 16, maxHeight: 668, placement: 'below' })
  })
  it('opens above a low node and stays inside the viewport', () => {
    expect(resolveAssetPickerPlacement({
      anchor: { top: 680, bottom: 710, left: 420 },
      popupWidth: 300,
      popupHeight: 480,
      viewportWidth: 1200,
      viewportHeight: 800,
    })).toEqual({ top: 196, left: 420, maxHeight: 668, placement: 'above' })
  })

  it('opens below when that side has enough room', () => {
    expect(resolveAssetPickerPlacement({
      anchor: { top: 40, bottom: 70, left: 30 },
      popupWidth: 300,
      popupHeight: 360,
      viewportWidth: 1200,
      viewportHeight: 800,
    })).toEqual({ top: 74, left: 30, maxHeight: 718, placement: 'below' })
  })

  it('clamps width and height when neither side can fit the preferred size', () => {
    const result = resolveAssetPickerPlacement({
      anchor: { top: 250, bottom: 280, left: 760 },
      popupWidth: 300,
      popupHeight: 700,
      viewportWidth: 900,
      viewportHeight: 500,
    })
    expect(result).toEqual({ top: 8, left: 592, maxHeight: 238, placement: 'above' })
  })
})
