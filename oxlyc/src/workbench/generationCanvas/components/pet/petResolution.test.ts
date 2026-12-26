import { describe, expect, it } from 'vitest'
import { faceTexture } from './petEyes'
import { createPetMotion } from './petMotion'
import { CELL, MAX_DETAIL, rasterSize } from './petResolution'
import { drawSkin, GRID, RIG_SIZE, skin } from './petSkin'

describe('pet artwork at different display sizes', () => {
  it('covers the displayed pixels up to the source limit, with an exact mesh and walking aspect ratio', () => {
    for (const ratio of [1, 1.25, 1.5, 2, 3]) {
      for (let step = 10; step <= 30; step++) {
        const width = Math.round(98 * step / 10) * ratio
        for (const limit of [CELL, MAX_DETAIL]) {
          const value = rasterSize(width, limit)
          expect(value).toBeGreaterThanOrEqual(Math.min(width, limit))
          expect(value).toBeLessThanOrEqual(limit)
          expect(value % GRID).toBe(0)
          expect(Number.isInteger(value * 12 / 11)).toBe(true)
        }
      }
    }
    expect(rasterSize(98)).toBe(RIG_SIZE)
    expect(rasterSize(294)).toBe(308)
    expect(rasterSize(294 * 2, MAX_DETAIL)).toBeGreaterThan(CELL)
  })

  it.each([176, 220, 264, 308, 352, 396, 440])('samples the full cell and eye mask at %i pixels', size => {
    const pixels = new Uint8ClampedArray(size * size * 4).fill(180)
    const frame = new Uint8ClampedArray(pixels.length)
    const grid = new Float32Array((GRID + 1) ** 2 * 2)
    const motion = createPetMotion()(100, 'idle', {}, {})
    const eyes = faceTexture('idle', pixels, size)
    const texture = eyes.sample({ ...motion, dizzy: true })
    const at = (x: number, y: number) => 4 * (Math.floor(y * size / CELL) * size + Math.floor(x * size / CELL))
    // A fixed 9px patch misses the outer iris at high resolution.
    const i = at(135, 124)
    expect(texture.slice(i, i + 3)).not.toEqual(pixels.slice(i, i + 3))
    expect(texture[at(143, 124)]).toBe(180)
    skin(grid, 'idle', motion, size)
    drawSkin(grid, texture, frame, size)
    expect(frame[at(154, 287) + 3]).toBe(180)
    expect(frame[at(282, 278) + 3]).toBe(180)
    expect(texture[at(154, 287) + 3]).toBe(180)
  })

  it.each(['idle', 'wave', 'carry', 'pinch', 'surprise', 'wink', 'pucker', 'think'] as const)(
    'covers every changing pixel in the %s eye region', pose => {
      const motion = createPetMotion()(100, 'idle', {}, {})
      for (let size = RIG_SIZE; size <= MAX_DETAIL; size += GRID) {
        const art = new Uint8ClampedArray(size * size * 4).fill(180)
        const face = faceTexture(pose, art, size)
        const [x, y, w, h] = face.bounds!
        expect(w * h).toBeLessThan(size * size * .04)
        const before = face.sample({ ...motion, gazeX: -1 }).slice()
        const after = face.sample({ ...motion, dizzy: true })
        for (let row = y; row < y + h; row++) {
          const start = 4 * (row * size + x)
          before.set(after.subarray(start, start + 4 * w), start)
        }
        expect(before.every((value, i) => value === after[i])).toBe(true)
      }
    })

  it('keeps the face, clothes and feet fixed during a wave and settles the wrist afterwards', () => {
    const move = createPetMotion()
    const grid = new Float32Array((GRID + 1) ** 2 * 2)
    move(100, 'wave', {}, {})
    for (const now of [275, 590, 1650]) {
      const motion = move(now, 'wave', { look: { x: -140, y: 95, at: now } }, { scene: 'wind' })
      skin(grid, 'wave', motion, CELL)
      let changed = 0
      for (let y = 0; y <= GRID; y++) for (let x = 0; x <= GRID; x++) {
        const i = (y * (GRID + 1) + x) * 2
        const u = x * CELL / GRID, v = y * CELL / GRID
        if (grid[i] === u && grid[i + 1] === v) continue
        expect(u).toBeLessThan(115)
        expect(Math.hypot(u - 89, v - 157)).toBeLessThan(31)
        changed++
      }
      if (now === 1650) expect(changed).toBe(0)
      else expect(changed).toBeGreaterThan(0)
    }
  })

  it.each(['squish', 'pinch', 'pucker', 'surprise'] as const)('pulls the %s cheek without dragging the eyelids', pose => {
    const motion = createPetMotion()(100, 'pinch', { hold: { dx: 0, dy: 0, cheek: 1, travel: 0 } }, {})
    const still = new Float32Array((GRID + 1) ** 2 * 2)
    const pulled = new Float32Array(still.length)
    skin(still, pose, { ...motion, tug: 0, tugY: 0 }, CELL)
    skin(pulled, pose, { ...motion, tug: 1.5, tugY: 1 }, CELL)
    const eye = (17 * (GRID + 1) + 18) * 2
    const cheek = (20 * (GRID + 1) + 12) * 2
    expect(pulled.slice(eye, eye + 2)).toEqual(still.slice(eye, eye + 2))
    expect(pulled[cheek] - still[cheek]).toBeGreaterThan(6)
    for (let y = 17; y <= 22; y++) {
      for (let x = 4; x <= 20; x++) {
        const i = (y * (GRID + 1) + x) * 2
        expect(pulled[i + 2]).toBeGreaterThan(pulled[i])
      }
    }
  })
})
