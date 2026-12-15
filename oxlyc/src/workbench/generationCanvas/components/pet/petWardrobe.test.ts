import { expect, it } from 'vitest'
import { actions, createWardrobe, outfits } from './petWardrobe'
import { workCell } from './petWorkAtlas'
import { createWorkMoves } from './petWorkMoves'

it('uses each outfit once per bag, never repeats across bags, and keeps it through a choice', () => {
  const wardrobe = createWardrobe(() => .21)
  const worn = []
  for (let i = 0; i < 12; i++) {
    wardrobe.update('thinking', undefined)
    const outfit = wardrobe.dress('ponder')!.outfit
    expect(outfit).not.toBe(worn.at(-1))
    worn.push(outfit)
    wardrobe.update('reading', 'attachment')
    expect(wardrobe.dress('read')?.outfit).toBe(outfit)
    wardrobe.update('reading', 'find')
    expect(wardrobe.cue).toBe('find')
    expect(wardrobe.dress('walk')?.outfit).toBe(outfit)
    wardrobe.update('waiting', undefined)
    expect(wardrobe.dress('ask')?.outfit).toBe(outfit)
    wardrobe.update('writing', undefined)
    expect(wardrobe.dress('type')?.outfit).toBe(outfit)
    wardrobe.update(i % 2 ? 'done' : 'error', undefined)
    expect(wardrobe.dress(i % 2 ? 'gift' : 'oops')?.outfit).toBe(outfit)
    if (i % 3 === 0) wardrobe.update('idle', undefined)
    if (i % 4 === 3) expect(new Set(worn.slice(-4))).toEqual(new Set(outfits))
  }
})

it('keeps all 64 work illustrations in bounds with distinct crops, including each walking pair', () => {
  const crops = new Set<string>()
  for (const outfit of outfits) {
    for (const action of actions) {
      const [image, width, height, [x, y]] = workCell({ outfit, action })
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x + 308).toBeLessThanOrEqual(width)
      expect(y + 308).toBeLessThanOrEqual(height)
      crops.add([image, x, y].join(':'))
    }
    expect(workCell({ outfit, action: 'walk' }, 1)).toEqual(workCell({ outfit, action: 'stride' }))
  }
  expect(crops.size).toBe(64)
})

it('keeps the complete set of working poses available, with specific stills for reduced motion', () => {
  const workMoves = createWorkMoves(() => .32)
  const seen = new Set()
  for (const phase of ['thinking', 'reading', 'writing', 'creating', 'working', 'waiting', 'done', 'error'] as const) {
    const routines = new Set()
    for (let i = 0; i < 4; i++) {
      const steps = workMoves(phase, i, false)
      routines.add(steps.map(s => s.action).join())
      for (const step of steps) {
        seen.add(step.action)
        expect(step.ms).toBeGreaterThanOrEqual(1900)
        expect(step.ms).toBeLessThanOrEqual(3000)
      }
      const duration = steps.reduce((n, s) => n + s.ms, 0)
      expect(duration).toBeGreaterThanOrEqual(6000)
      expect(duration).toBeLessThanOrEqual(8500)
    }
    if (!['waiting', 'done', 'error'].includes(phase)) expect(routines.size).toBe(4)
  }
  expect(seen).toEqual(new Set(actions.filter(a => a !== 'stride' && a !== 'walk')))
  expect(workMoves('reading', 0, true, 'attachment')[0].action).toBe('read')
  expect(workMoves('reading', 0, true, 'find')[0].action).toBe('search')
  expect(workMoves('working', 0, true, 'prompt')[0].action).toBe('type')
  expect(workMoves('creating', 1, true, 'camera')).toHaveLength(1)
})
