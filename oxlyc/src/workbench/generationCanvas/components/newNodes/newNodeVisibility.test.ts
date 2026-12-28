import { describe, expect, it } from 'vitest'
import { enoughInView, HIGHLIGHT_MS } from './newNodeVisibility'

const view = { left: 100, top: 50, width: 800, height: 600 }
const card = { left: 200, top: 200, width: 400, height: 200 }

describe('new card visibility', () => {
  it('requires half the area inside the viewport, including both axes', () => {
    expect(HIGHLIGHT_MS).toBe(4000)
    expect(enoughInView({ ...card, left: 700 }, view)).toBe(true)
    expect(enoughInView({ ...card, left: 701 }, view)).toBe(false)
    expect(enoughInView({ ...card, left: 700, top: 550 }, view)).toBe(false)
    expect(enoughInView({ ...card, left: 920, top: 710 }, view)).toBe(false)
    expect(enoughInView({ ...card, left: -100 }, view)).toBe(true)
    expect(enoughInView({ ...card, left: -101 }, view)).toBe(false)
  })

  it('does not require zooming out for a card larger than the screen', () => {
    const large = { left: -500, top: -500, width: 2400, height: 1800 }
    expect(enoughInView(large, view)).toBe(true)
    expect(enoughInView({ ...large, left: 501 }, view)).toBe(false)
    expect(enoughInView({ ...large, height: 120, top: 80 }, view)).toBe(true)
    expect(enoughInView(large, { ...view, height: 0 })).toBe(false)
    expect(enoughInView({ ...card, width: 0 }, view)).toBe(false)
  })
})
