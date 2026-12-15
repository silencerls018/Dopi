import { describe, expect, it } from 'vitest'
import { dashImpact, dashToCard } from './petDash'
import { measureGarden } from './petStage'

const stage = measureGarden({
  clientWidth: 1000, clientHeight: 720,
  getBoundingClientRect: () => ({ width: 1000, height: 720 }),
  querySelectorAll: () => [],
} as unknown as HTMLElement)
const field = { ...stage, nodes: [{ left: 300, right: 590, top: 300, bottom: 430 }] }

describe('running into an obstacle', () => {
  it('can reach a card in a short lane, but will not cross controls or target a blank stage', () => {
    const start = { x: 755, y: 414 }
    const pad = { left: 247, top: 288, right: 643, bottom: 534 }
    const controls = { left: 680, top: 0, right: 735, bottom: 720 }
    expect(dashToCard({ ...field, blocks: [pad] }, start)).toEqual({ x: 643, y: 414 })
    expect(dashToCard({ ...field, blocks: [pad, controls] }, start)).toBeUndefined()
    expect(dashToCard(stage, start)).toBeUndefined()
  })
  it.each([
    [55, 350], [945, 350], [600, 110], [600, 702],
  ])('can stumble at the viewport rim at (%s, %s)', (x, y) => {
    expect(dashImpact(stage, { x: 510, y: 380 }, { x, y })).toBe('tumble')
  })
  it.each([
    [70, 400, 247, 400], [910, 400, 643, 400],
    [435, 115, 435, 288], [435, 698, 435, 534],
  ])('detects a run from (%s, %s) into a padded node edge', (sx, sy, x, y) => {
    expect(dashImpact(field, { x: sx, y: sy }, { x, y })).toBe('bonk')
  })
  it('ignores a gentle stop, a parallel path, and a stop next to controls', () => {
    const end = { x: 247, y: 380 }
    expect(dashImpact(field, { x: 230, y: 380 }, end)).toBeUndefined()
    expect(dashImpact(field, { x: 247, y: 135 }, end)).toBeUndefined()
    expect(dashImpact(stage, { x: 70, y: 380 }, end)).toBeUndefined()
  })
})
