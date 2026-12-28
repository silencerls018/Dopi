import { describe, expect, it, vi } from 'vitest'
import { createPointerMotion } from './pointerMotion'

describe('background pointer motion', () => {
  it('starts at the pointer, accelerates and comes to rest without overshooting', () => {
    const samples: number[] = []
    const motion = createPointerMotion(x => samples.push(x))
    motion.target(200, 100, 0)
    motion.target(500, 100, 10)
    expect(samples).toEqual([200])
    for (let t = 30; t < 800; t += 20) motion.step(t)
    const distances = samples.slice(1).map((x, i) => x - samples[i])
    expect(distances.every(d => d > 0)).toBe(true)
    expect(distances[0]).toBeLessThan(distances[2])
    expect(distances.at(-1)).toBeLessThan(distances[0])
    expect(samples.at(-1)).toBe(500)
    expect(motion.moving()).toBe(false)
    const count = samples.length
    motion.step(5000)
    expect(samples).toHaveLength(count)
  })

  it('follows the same curve when frame cadence or input frequency changes', () => {
    function position(step: number) {
      const emit = vi.fn()
      const motion = createPointerMotion(emit)
      motion.target(0, 0, 0)
      motion.target(240, -120, 10)
      for (let t = 10 + step; t <= 210; t += step) {
        motion.target(240, -120, t - 2)
        motion.step(t)
      }
      return emit.mock.lastCall!
    }
    const [x, y] = position(50)
    expect(x).toBeCloseTo(position(10)[0], 6)
    expect(y).toBeCloseTo(position(25)[1], 6)
    expect(x).toBeGreaterThan(216)
    expect(x).toBeLessThan(240)
  })

  it('retargets from the displayed position, discards stale trails, and wakes after sleep', () => {
    const emit = vi.fn()
    const motion = createPointerMotion(emit)
    motion.target(50, 50, 0)
    motion.target(250, 250, 10000)
    motion.step(10030)
    const [x] = emit.mock.lastCall!
    expect(x).toBeGreaterThan(50)
    expect(x).toBeLessThan(100)
    motion.target(60, 60, 10031)
    motion.step(10062)
    expect(emit.mock.lastCall![0]).toBeGreaterThanOrEqual(60)
    motion.clear()
    motion.step(10100)
    expect(emit).toHaveBeenCalledTimes(3)
    motion.target(800, 700, 12000)
    expect(emit).toHaveBeenLastCalledWith(800, 700)
    expect(motion.moving()).toBe(false)
  })
})
