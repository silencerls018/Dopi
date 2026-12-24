import { describe, expect, it } from 'vitest'
import { canvasNavigationLayout } from './useCanvasNavigationDock'

const standard = { tools: 368, side: 226, orb: 0, orbHeight: 0, touch: false }

describe('canvas bottom navigation', () => {
  it('gives new space to episodes as the batch button disappears', () => {
    const batch = canvasNavigationLayout(1280, false, standard)
    const plain = canvasNavigationLayout(1280, false, { ...standard, side: 78 })
    expect(plain.availableWidth - batch.availableWidth).toBe(148)
    expect(batch.compact).toBe(false)
    expect(batch.left + 10 + standard.tools + 15 + batch.availableWidth + 8 + standard.side + batch.right).toBe(1280)
  })

  it.each([
    [974, 368, false, false, false],
    [765, 267, true, false, false],
    [470, 197, true, true, false],
    [240, 32, true, true, true],
  ] as const)('keeps a usable scene rail at %ipx of canvas width', (width, tools, compact, groupSide, tiny) => {
    const dock = canvasNavigationLayout(width, false, { ...standard, tools })
    expect(dock).toMatchObject({ compact, groupSide, tiny })
    expect(dock.availableWidth).toBeGreaterThanOrEqual(156)
    if (groupSide) {
      const closed = canvasNavigationLayout(width, false, { ...standard, tools, side: 0 })
      expect(closed.availableWidth).toBe(dock.availableWidth)
    }
  })

  it('keeps independent orb camera controls clear of the scene picker and appearance controls', () => {
    const orb = { ...standard, orb: 423, orbHeight: 40 }
    const regular = canvasNavigationLayout(1440, false, orb)
    expect(regular.left).toBe(16 + orb.orb + 8)
    expect(regular.orbOnTop).toBe(false)
    const narrow = canvasNavigationLayout(360, false, { ...orb, orb: 328, orbHeight: 70 })
    expect(narrow.orbOnTop).toBe(true)
    expect(narrow.groupSide).toBe(false)
    expect(narrow.sideBottom).toBeGreaterThan(64 + 70)
    expect(narrow.availableWidth).toBe(318)
  })

  it('keeps the read-only camera controls accessible without reserving a scene rail', () => {
    expect(canvasNavigationLayout(600, true, standard).compact).toBe(false)
    expect(canvasNavigationLayout(280, true, standard)).toMatchObject({ tiny: true, groupSide: true })
    expect(canvasNavigationLayout(0, false, standard).availableWidth).toBe(0)
  })

  it('reserves room for larger touch controls before they crowd out the scene picker', () => {
    const touch = { ...standard, touch: true }
    expect(canvasNavigationLayout(1100, false, touch).compact).toBe(true)
    expect(canvasNavigationLayout(800, false, touch).groupSide).toBe(true)
    expect(canvasNavigationLayout(540, false, touch).tiny).toBe(true)
    expect(canvasNavigationLayout(240, false, { ...touch, tools: 44 }).availableWidth).toBeGreaterThanOrEqual(156)
  })
})
