import { describe, expect, it } from 'vitest'
import { selectionToolbarPosition } from './selectionToolbarPosition'

describe('selection controls with a floating category strip', () => {
  const view = { zoom: 0.55, offset: { x: 60, y: 100 } }
  const stage = { width: 1440, height: 900 }
  const toolbar = { width: 400, height: 46 }

  it('keeps the top row clickable when a large selection reaches the category strip', () => {
    const anchor = { centerX: 1000, top: -2, headerBottom: -2 }
    expect(selectionToolbarPosition(anchor, view, stage, toolbar).y).toBeLessThan(64)
    expect(selectionToolbarPosition(anchor, view, stage, toolbar, 64).y).toBeGreaterThanOrEqual(72)
  })

  it('preserves the usual placement when the strip is clear and keeps controls on small screens', () => {
    const anchor = { centerX: 1000, top: 240, headerBottom: 260 }
    const normal = selectionToolbarPosition(anchor, view, stage, toolbar)
    expect(selectionToolbarPosition(anchor, view, stage, toolbar, 64)).toEqual(normal)
    const small = selectionToolbarPosition(anchor, view, { width: 426, height: 310 }, toolbar, 72)
    expect(small.x + toolbar.width).toBeLessThanOrEqual(418)
    expect(small.y + toolbar.height).toBeLessThanOrEqual(302)
  })
})
