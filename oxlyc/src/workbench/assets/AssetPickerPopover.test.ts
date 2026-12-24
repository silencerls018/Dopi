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

  it('repositions after switching between grid and larger comparison on a narrow rail', () => {
    const viewport = {
      anchor: { top: 420, bottom: 468, left: 45, right: 93 },
      popupHeight: 510, viewportWidth: 660, viewportHeight: 700, preferSide: true, minimumHeight: 300,
    }
    expect(resolveAssetPickerPlacement({ ...viewport, popupWidth: 510 }))
      .toEqual({ top: 182, left: 97, maxHeight: 684, placement: 'right' })
    expect(resolveAssetPickerPlacement({ ...viewport, popupWidth: 594 }))
      .toEqual({ top: 8, left: 45, maxHeight: 408, placement: 'above' })
  })

  it('uses the free side of an @ caret when neither above nor below has space for a row', () => {
    const result = resolveAssetPickerPlacement({
      anchor: { top: 218, bottom: 240, left: 687, right: 694 },
      popupWidth: 594, popupHeight: 510, viewportWidth: 880, viewportHeight: 460, minimumHeight: 300,
    })
    expect(result).toEqual({ top: 8, left: 89, maxHeight: 444, placement: 'left' })
  })

  it.each([240, 480, 620])('keeps the picker usable at %ipx height without space to the sides', viewportHeight => {
    const result = resolveAssetPickerPlacement({
      anchor: { top: viewportHeight / 2 - 10, bottom: viewportHeight / 2 + 10, left: 250, right: 260 },
      popupWidth: 336, popupHeight: 510, viewportWidth: 360, viewportHeight, minimumHeight: 300,
    })
    const maxHeight = Math.min(300, viewportHeight - 16)
    expect(result).toEqual({ top: viewportHeight - maxHeight - 8, left: 16, maxHeight, placement: 'below' })
  })

  it.each([-600, 1600])('handles an anchor scrolled beyond the viewport to %ipx', coord => {
    const result = resolveAssetPickerPlacement({
      anchor: { top: coord, bottom: coord + 40, left: coord, right: coord + 40 },
      popupWidth: 594, popupHeight: 510, viewportWidth: 840, viewportHeight: 640, preferSide: true, minimumHeight: 300,
    })
    expect(result.left).toBeGreaterThanOrEqual(8)
    expect(result.top).toBeGreaterThanOrEqual(8)
    expect(result.left + 594).toBeLessThanOrEqual(832)
    expect(result.top + 510).toBeLessThanOrEqual(632)
  })

  it('lets a picker grow again after a tiny screen had clamped the measured height', () => {
    const result = resolveAssetPickerPlacement({
      anchor: { top: 210, bottom: 235, left: 235, right: 245 },
      popupWidth: 336, popupHeight: 220, viewportWidth: 360, viewportHeight: 450, minimumHeight: 300,
    })
    expect(result.maxHeight).toBe(300)
  })
})
