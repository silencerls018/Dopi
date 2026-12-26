import { describe, expect, it } from 'vitest'
import { petWalkTarget, type PetRect } from './petPaths'
import { measureGarden } from './petStage'
import { rompGap, rompStage } from './petRompPath'

function garden(size = 98, raw: PetRect[] = [], width = 960, height = 660) {
  const cards = raw.map(rect => ({
    closest: () => null, matches: () => true,
    getBoundingClientRect: () => ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top }),
  }))
  return measureGarden({
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }), querySelectorAll: () => cards,
  } as unknown as HTMLElement, size)
}

describe('dropping Ranran beside a companion', () => {
  it.each([98, 196, 294])('allows a short unobstructed approach without shifting the companion at %ipx', size => {
    const animal = { x: 490, y: 510 }
    for (const side of [-1, 1]) {
      const drop = { x: animal.x - side * (rompGap(size) + 110), y: animal.y - 35 }
      const stage = rompStage(garden(size), drop, animal, true)!
      expect(stage.feet.x + side * rompGap(size)).toBeCloseTo(animal.x)
      expect(stage.feet.y).toBe(animal.y)
      expect(stage.chase).toBeUndefined()
      expect(stage.head).toBe(false)
    }
  })

  it('skips a distant, cramped or obstructed automatic encounter', () => {
    const drop = { x: 300, y: 510 }
    expect(rompStage(garden(), drop, { x: 620, y: 510 }, true)).toBeUndefined()
    expect(rompStage(garden(), drop, { x: 32, y: 510 }, true)).toBeUndefined()
    const blocked = garden(98, [{ left: 370, right: 380, top: 410, bottom: 560 }])
    expect(rompStage(blocked, drop, { x: 530, y: 510 }, true)).toBeUndefined()
  })

  it.each([98, 108, 196, 294])('keeps both actors together and their run reversible at %ipx', size => {
    const field = garden(size)
    const animal = { x: 490, y: 510 }
    for (const side of [-1, 1]) {
      const drop = { x: animal.x - side * 70, y: animal.y + 5 }
      const pose = rompStage(field, drop, animal)!
      expect(pose.side).toBe(side)
      expect(pose.feet.x + side * rompGap(size)).toBeCloseTo(animal.x)
      expect(pose.feet.y).toBe(animal.y)
      expect(pose.head).toBe(true)
      const end = pose.chase!
      expect((end.x - pose.feet.x) * side).toBeGreaterThanOrEqual(95)
      expect(petWalkTarget(field.bounds, field.blocks, pose.feet, end)).toEqual(end)
      expect(petWalkTarget(field.bounds, field.blocks, end, pose.feet)).toEqual(pose.feet)
    }
  })

  it('moves an overlapping drop to the rim occupied by a kitten', () => {
    const field = garden(196, [{ left: 220, top: 370, right: 650, bottom: 640 }])
    const pose = rompStage(field, { x: 336, y: 420 }, { x: 420, y: 370 })!
    expect(pose.feet.y).toBe(358)
    expect(pose.feet.x + rompGap(field.size)).toBeCloseTo(420)
    expect(pose.head).toBe(true)
    expect(pose.chase?.y).toBe(pose.feet.y)
  })

  it('detects a low ceiling and reverses at a thin obstacle in the animal’s lane', () => {
    const roof = { left: 180, right: 520, top: 100, bottom: 205 }
    const wall = { left: 505, right: 508, top: 250, bottom: 460 }
    const field = garden(98, [roof, wall])
    const pose = rompStage(field, { x: 335, y: 325 }, { x: 400, y: 325 })!
    expect(pose.side).toBe(1)
    expect(pose.head).toBe(false)
    expect(pose.chase!.x).toBeLessThan(pose.feet.x)
    expect(pose.chase!.x - rompGap(98)).toBeGreaterThanOrEqual(44)
    expect(pose.feet.y).toBe(325)
  })

  it('fits a narrow stage without sending a companion offscreen', () => {
    const field = garden(98, [], 190, 200)
    const pose = rompStage(field, { x: 85, y: 140 }, { x: 152, y: 140 })!
    expect(pose.feet.x + rompGap(98) + 44).toBeLessThanOrEqual(field.width)
    expect(pose.head).toBe(false)
    expect(pose.chase).toBeUndefined()
  })

  it('declines unreachable, invalid or completely obstructed stages', () => {
    const drop = { x: 360, y: 300 }
    expect(rompStage(garden(), drop, { x: NaN, y: 390 })).toBeUndefined()
    expect(rompStage(garden(), drop, { x: 890, y: 630 })).toBeUndefined()
    expect(rompStage(garden(98, [], 148), { x: 70, y: 250 }, { x: 105, y: 260 })).toBeUndefined()
    expect(rompStage(garden(98, [{ left: 10, top: 0, right: 920, bottom: 650 }]), drop, drop)).toBeUndefined()
  })
})
