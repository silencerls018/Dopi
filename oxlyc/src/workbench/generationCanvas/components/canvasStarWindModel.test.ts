import { describe, expect, it } from 'vitest'
import { blowStarWind, createStarWindField, resetStarWind, rippleStarWind, stepStarWind } from './canvasStarWindModel'

describe('starwind motion', () => {
  it.each([[80, 0], [-80, 0], [0, 80], [0, -80], [60, -60]])('follows the pointer vector (%s, %s), including reversals', (dx, dy) => {
    const field = createStarWindField(400, 300)
    blowStarWind(field, { x: 100 - dx / 2, y: 100 - dy / 2 }, { x: 100 + dx / 2, y: 100 + dy / 2 }, 32)
    stepStarWind(field, 1 / 60)
    const point = field.points.find(p => p.x === 100 && p.y === 100)!
    expect(Math.sign(point.dx)).toBe(Math.sign(dx))
    expect(Math.sign(point.dy)).toBe(Math.sign(dy))
  })
  it('reacts more strongly to a faster sweep and leaves distant stars untouched', () => {
    const slow = createStarWindField(500, 400), fast = createStarWindField(500, 400)
    for (const [field, elapsed] of [[slow, 120], [fast, 16]] as const) {
      blowStarWind(field, { x: 60, y: 100 }, { x: 140, y: 100 }, elapsed)
      stepStarWind(field, .016)
      expect(field.points.find(p => p.x === 386 && p.y === 364)!.dx).toBe(0)
    }
    expect(fast.points.find(p => p.x === 100 && p.y === 100)!.dx).toBeGreaterThan(slow.points.find(p => p.x === 100 && p.y === 100)!.dx)
  })
  it('covers the path between sparse samples instead of only the final pointer position', () => {
    const field = createStarWindField(800, 300)
    blowStarWind(field, { x: 20, y: 100 }, { x: 700, y: 100 }, 50)
    expect(field.points.find(p => p.x === 232 && p.y === 100)!.vx).toBeGreaterThan(0)
  })
  it('caps displacement and completely settles after the pointer leaves', () => {
    const field = createStarWindField(400, 300)
    for (let i = 0; i < 150; i++) {
      blowStarWind(field, { x: 20, y: 100 }, { x: 200, y: 100 }, 16)
      stepStarWind(field, 1 / 60)
      for (const p of field.active) expect(Math.hypot(p.dx, p.dy)).toBeLessThanOrEqual(14.000001)
    }
    for (let i = 0; i < 240; i++) stepStarWind(field, 1 / 60)
    expect(field.active.size).toBe(0)
    expect(stepStarWind(field, 1 / 60)).toBe(false)
    expect(field.points.every(p => p.dx === 0 && p.dy === 0)).toBe(true)
  })
  it('propagates click feedback radially, then stops', () => {
    const field = createStarWindField(500, 500)
    rippleStarWind(field, { x: 210, y: 210 })
    for (let i = 0; i < 15; i++) stepStarWind(field, 1 / 60)
    expect(field.points.find(p => p.x === 188 && p.y === 210)!.dx).toBeLessThan(0)
    expect(field.points.find(p => p.x === 232 && p.y === 210)!.dx).toBeGreaterThan(0)
    expect(field.points.find(p => p.x === 12 && p.y === 12)!.glow).toBe(0)
    for (let i = 0; i < 240; i++) stepStarWind(field, 1 / 60)
    expect(stepStarWind(field, 1 / 60)).toBe(false)
  })
  it('bounds large screens and repeated clicks, and clears all movement on cancellation', () => {
    const field = createStarWindField(7680, 4320)
    expect(field.points.length).toBeLessThanOrEqual(6000)
    for (let i = 0; i < 100; i++) rippleStarWind(field, { x: 100, y: 100 })
    expect(field.waves).toHaveLength(3)
    stepStarWind(field, .032)
    resetStarWind(field)
    expect(field.waves).toHaveLength(0)
    expect(field.active.size).toBe(0)
    expect(stepStarWind(field, .016)).toBe(false)
  })
})
