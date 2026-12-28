import { describe, expect, it } from 'vitest'
import { createPetCircle, createPetGestures } from './petGestures'

describe('follow a circle', () => {
  const trace = (circle: ReturnType<typeof createPetCircle>, dir = 1, start = 0, radius = 55) =>
    Array.from({ length: 25 }, (_, i) => {
      const angle = dir * i * Math.PI / 12
      return circle.sample(radius * Math.cos(angle), radius * Math.sin(angle), start + i * 33)
    }).filter(Boolean)

  it('follows a complete turn in either direction and cools down even after reset', () => {
    const circle = createPetCircle()
    expect(trace(circle)).toEqual(['clockwise'])
    circle.reset()
    expect(trace(circle, -1, 900)).toEqual([])
    expect(trace(circle, -1, 6000)).toEqual(['counterclockwise'])
  })

  it('ignores jitter, broad mouse movements, reversals and interrupted arcs', () => {
    expect(trace(createPetCircle(), 1, 0, 12)).toEqual([])
    expect(trace(createPetCircle(), 1, 0, 100)).toEqual([])
    const circle = createPetCircle()
    for (let i = 0; i < 60; i++) {
      if (i === 42) circle.reset()
      const a = Math.abs(12 - i) * Math.PI / 12
      expect(circle.sample(55 * Math.cos(a), 55 * Math.sin(a), i * 35 + (i >= 24 ? 500 : 0))).toBeUndefined()
    }
  })
})

const head = [26, 72, 26, 72, 26]
const right = [155, 215, 155, 215, 155]
const left = right.map(x => 98 - x)

describe('pet gestures', () => {
  it('requires two complete back-and-forth strokes and can start in either direction', () => {
    for (const path of [head, [70, 30, 70, 30, 70]]) {
      const pet = createPetGestures()
      expect(path.map((x, i) => pet.sample(x, 24, i * 110))).toEqual([null, null, null, null, 'stroke'])
    }
  })

  it('recognizes waving on either side but never across the pet', () => {
    for (const side of [left, right]) {
      const pet = createPetGestures()
      expect(side.map((x, i) => pet.sample(x, 48, i * 110))).toEqual([null, null, null, null, 'beckon'])
    }
    const pet = createPetGestures()
    for (const [i, x] of [155, 215, 155, -117, -57, 155, 215].entries()) {
      expect(pet.sample(x, 45, i * 110)).toBeNull()
    }
  })

  it('accepts sparse, dense and subpixel paths with small course corrections', () => {
    for (const count of [1, 4, 18, 120]) {
      const pet = createPetGestures()
      const reactions = []
      for (let i = 0; i <= count * 4; i++) {
        const t = i / count
        const x = 48.5 - 22 * Math.cos(t * Math.PI) + Math.sin(i) * 2
        const value = pet.sample(x, 23 + Math.sin(i) * 4, t * 200)
        if (value) reactions.push(value)
      }
      expect(reactions).toEqual(['stroke'])
    }
  })

  it('ignores hovering, jitter, one-way motion, vertical swipes and movement above the pet', () => {
    const pet = createPetGestures()
    const traces = [
      head.map(() => [49, 32]), head.map(x => [40 + x * .14, 22]),
      [11, 30, 50, 70, 87].map(x => [x, 12]), head.map(x => [x, x < 50 ? 4 : 43]),
      head.map(x => [x, 80]), head.map(x => [x, -95]), right.map(x => [x, -78]),
      right.map(x => [x + 200, 20]), right.map(x => [130 + x * .35, 15]),
    ]
    for (const trace of traces) {
      pet.reset()
      for (const [i, [x, y]] of trace.entries()) expect(pet.sample(x, y, i * 120)).toBeNull()
    }
  })

  it('cannot join movements across a pause, an invalid clock or a reset', () => {
    const pet = createPetGestures()
    for (const times of [
      [0, 50, 100, 900, 950], [0, 490, 980, 1470, 1960], [0, 20, 40, 60, 80],
      [70, 160, 75, 180, 270], [10, 50, NaN, 140, 170],
    ]) {
      pet.reset()
      expect(head.map((x, i) => pet.sample(x, 20, times[i])).filter(Boolean)).toEqual([])
    }
    pet.reset()
    head.slice(0, 4).forEach((x, i) => pet.sample(x, 22, i * 100))
    pet.reset()
    expect(pet.sample(25, 22, 400)).toBeNull()
  })

  it('cools down per gesture without suppressing a different interaction', () => {
    const pet = createPetGestures()
    const play = (path: number[], start: number) => path.map((x, i) => pet.sample(x, 30, start + i * 110)).filter(Boolean)
    expect(play(head, 0)).toEqual(['stroke'])
    pet.reset()
    expect(play(head, 500)).toEqual([])
    expect(play(right, 1000)).toEqual(['beckon'])
    expect(play(left, 1600)).toEqual([])
    expect(play(head, 4000)).toEqual(['stroke'])
    expect(play(left, 7000)).toEqual(['beckon'])
  })
})
