import { describe, expect, it } from 'vitest'
import { choiceSpace } from './petChoiceSpace'

describe('canvas choice placement', () => {
  it('uses the whole canvas while collapsed or in the sidebar', () => {
    expect(choiceSpace(980, 610, 400, 500)).toEqual({ x: 0, y: 0, width: 980, height: 610 })
  })

  it('uses the nearer clear side as the pet and floating chat move', () => {
    const box = { x: 430, y: 60, width: 380, height: 580 }
    expect(choiceSpace(1250, 700, 200, 500, box)?.width).toBe(430)
    expect(choiceSpace(1250, 700, 870, 500, box)?.x).toBe(810)
    expect(choiceSpace(1250, 700, 870, 500, { ...box, x: 820 })?.width).toBe(820)
  })

  it('can use the strip above or below a wide chat and falls back to a portrait when full', () => {
    const wide = { x: 10, y: 8, width: 780, height: 330 }
    expect(choiceSpace(800, 600, 250, 450, wide)?.y).toBe(338)
    expect(choiceSpace(800, 600, 250, 450, { ...wide, y: 260 })?.height).toBe(260)
    expect(choiceSpace(800, 600, 250, 450, { ...wide, height: 580 })).toBeUndefined()
  })
})
