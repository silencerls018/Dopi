import { describe, expect, it } from 'vitest'
import { createPetMotion } from './petMotion'
import { faceTexture } from './petEyes'
import { drawSkin, GRID, RIG_SIZE, skin } from './petSkin'

describe('local puppet motion', () => {
  it('leads with the eyes, follows the cursor before the shuttle, and converges on a visitor', () => {
    const move = createPetMotion()
    const world = { shuttle: { x: -400, y: -170 } }
    const input = { look: { x: 250, y: 0, at: 100 } }
    move(100, 'idle', input, world)
    const quick = move(140, 'idle', input, world)
    expect(quick.gazeX).toBeGreaterThan(quick.yaw)
    expect(quick.yaw).toBeGreaterThan(0)
    for (let i = 0; i < 12; i++) move(3000 + 40 * i, 'idle', input, world)
    const follow = move(3500, 'idle', input, world)
    expect(follow.yaw).toBeLessThan(-.65)
    expect(follow.pitch).toBeLessThan(0)
    for (let i = 0; i < 6; i++) move(3550 + 50 * i, 'idle', input, { guest: 'firefly' })
    expect(move(3850, 'idle', input, { guest: 'firefly' }).converge).toBeGreaterThan(.8)
  })

  it.each([-1, 1])('keeps side %i anchored through expression changes, recoils once and settles', cheek => {
    const move = createPetMotion()
    const hold = { cheek, dx: 70 * cheek, dy: 6, travel: 90 }
    move(100, 'pinch', { hold }, {})
    const pull = move(160, 'squish', { hold }, {})
    expect(pull.side).toBe(cheek)
    expect(pull.tug).toBeGreaterThan(.55)
    const drop = move(190, 'land', {}, {})
    expect(drop.release).toBe(true)
    expect(drop.side).toBe(cheek)
    expect(move(268, 'land', {}, {}).tug).toBeLessThan(0)
    expect(move(365, 'land', {}, {}).release).toBe(false)
    move(900, 'walk', {}, {})
    expect(move(1000, 'land', {}, {}).release).toBe(false)
  })

  it('a straight lift does not make her dizzy, reversing rapidly does', () => {
    const move = createPetMotion()
    const drag = (ms: number, dx: number, travel: number) =>
      move(ms, 'carry', { hold: { dx, dy: 0, cheek: 0, travel } }, {})
    expect(drag(0, 510, 510).dizzy).toBe(false)
    expect(drag(45, 120, 900).dizzy).toBe(true)
    expect(drag(1100, 120, 900).dizzy).toBe(false)
    expect(drag(1200, 500, 1280).dizzy).toBe(true)
    expect(move(1280, 'land', {}, {}).dizzy).toBe(false)
  })

  it('isolates the irises from the drawing and keeps the feet planted in wind', () => {
    const move = createPetMotion()
    const grid = new Float32Array((GRID + 1) ** 2 * 2)
    const art = new Uint8ClampedArray(RIG_SIZE * RIG_SIZE * 4).fill(120)
    const pixels = new Uint8ClampedArray(art.length)
    const face = faceTexture('idle', art)
    const motion = move(1030, 'idle', {}, { scene: 'foliage' })
    const composite = face.sample(motion)
    expect(composite).not.toBe(art)
    expect(composite.some((n, i) => n !== art[i])).toBe(true)
    expect(art.every(n => n === 120)).toBe(true)
    skin(grid, 'idle', motion)
    const foot = (41 * (GRID + 1) + 22) * 2
    expect(grid[foot]).toBe(88)
    expect(grid[foot + 1]).toBe(164)
    drawSkin(grid, composite, pixels)
    expect(pixels[(RIG_SIZE * 164 + 88) * 4 + 3]).toBe(120)
  })
})
