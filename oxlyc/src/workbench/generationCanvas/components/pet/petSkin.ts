import type { PetPose } from './PetSprite'
import type { PetMotion } from './petMotion'
import type { WorkAction } from './petWardrobe'

// Control points are in the original 308-unit drawing. Articulating one
// character in a small CPU buffer avoids a second WebGL context on the board.
export const GRID = 44
export const RIG_SIZE = GRID * 4
const STEP = 308 / GRID

export type Drawing = PetPose | 'pucker' | 'surprise'

function ramp(x: number) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)
}
function oval(u: number, v: number) {
  return ramp(1 - u * u - v * v)
}

/** Inverse skinning. Each lattice point belongs to several overlapping
 * joints, so hair roots stay attached and neither cheek can split at a seam.
 * Use drawing coordinates before the actor's CSS reflection and translation. */
export function skin(grid: Float32Array, pose: Drawing, m: PetMotion, action?: WorkAction) {
  const down = pose === 'land' || pose === 'flower'
  const cheek = pose === 'pinch' || pose === 'squish' || pose === 'pucker' || pose === 'surprise'
  const lifted = m.held || m.release
  const cheekX = pose === 'pucker' ? 74 : 98
  const damp = down ? .08 : lifted ? .33 : action ? .46 : 1
  const typing = action === 'type' || action === 'typeFast'
  const tapping = typing ? Math.sin(m.t * (action === 'typeFast' ? 14 : 10)) : 0
  const scan = action === 'search' || action === 'read' ? Math.sin(m.age * 2.9) : 0
  const lift = action === 'show' || action === 'gift' || action === 'tune' ? Math.sin(Math.min(1, m.age * 1.9) * Math.PI) : 0
  const roll = damp * (.072 * m.yaw + .02 * Math.sin(m.t * 2.3))
  const yaw = damp * m.yaw * 6.3 + scan * 4.5
  const pitch = damp * m.pitch * 4.7 + Math.abs(scan) * 2 + tapping * .55
  const wave = pose === 'wave' ? Math.sin(m.age * 12.5) : 0
  const bounce = down ? Math.sin(m.age * 21) * Math.exp(-m.age * 8) : 0
  const sway = m.hair * 14, bow = m.skirt * 10
  const puff = .5 + .5 * Math.sin(m.t * 4.7)
  let i = 0
  for (let y = 0; y <= 308; y += STEP) {
    const top = ramp((205 - y) / 67)
    const breath = m.breathe * (down ? 1.4 : 3.2) * ramp((256 - y) / 97) * ramp((y + 12) / 112)
    const hem = ramp((y - 170) / 72) * ramp((277 - y) / 32)
    const length = ramp((y - 87) / 174)
    for (let x = 0; x <= 308; x += STEP) {
      const dx = x - 154
      const outer = ramp((Math.abs(dx) - 56) / 54)
      const hair = length * outer
      const chest = oval(dx / 68, (y - 175) / 46)
      const skull = top * (1 - .7 * outer)
      let u = x - (yaw - roll * (y - 148)) * skull - sway * hair - bow * hem * (1 - outer)
      let v = y + breath - roll * dx * skull - pitch * skull + bounce * ramp((286 - y) / 100) * 9
      // Shoulder rise, weight of the ends of the hair and lift at the hem.
      u -= chest * dx * m.breathe * .024
      v += hair * (x < 154 ? -1 : 1) * sway * .27 - hem * Math.abs(bow) * .32
      if (typing) {
        // Keep the keyboard planted; alternate the two sleeves above it.
        v += tapping * (oval((dx - 42) / 37, (y - 192) / 33) - oval((dx + 42) / 37, (y - 192) / 33)) * 6
      } else if (lift) {
        v += lift * oval(dx / 99, (y - 193) / 57) * 7
      } else if (lifted) {
        // Each ankle kicks on its own beat below the skirt. The shoulders
        // follow the grip while the hips and cuffs lag behind the turn.
        const leg = ramp((y - 230) / 48) * ramp((84 - Math.abs(dx + 14)) / 32)
        const left = ramp((150 - x) / 27)
        const kick = (2 * left - 1) * m.kick
        u += leg * (kick * 7 + 9 * m.swing)
        v += leg * (5.5 + 6 * kick)
        const cuff = oval((Math.abs(dx) - 61) / 34, (y - 170) / 29)
        v += cuff * m.kick * (dx > 0 ? 5 : -5)
        if (cheek) {
          // Hold the nose and eyes still while the caught cheek stretches.
          const flesh = oval((u - cheekX) / 52, (v - 140) / 25)
          u += flesh * (pose === 'pucker' ? 11 : 19) * m.tug
          v -= flesh * m.tugY * 8
        }
      } else if (wave) {
        const hand = oval((x - 92) / 33, (y - 167) / 32)
        u -= wave * hand * 9
        v -= wave * hand * 3
      }
      if (pose === 'idle' || pose === 'wave') {
        const smile = oval((u - 152) / 15, (v - 141) / 10)
        v -= smile * (pose === 'wave' ? 3 : 1.5) * puff
      }
      grid[i++] = u / STEP * 4
      grid[i++] = v / STEP * 4
    }
  }
}

// Rasterize the continuous grid with bilinear texture sampling, without
// allocating paths per triangle or introducing seams in translucent strands.
export function drawSkin(grid: Float32Array, source: Uint8ClampedArray, out: Uint8ClampedArray) {
  const stride = (GRID + 1) * 2
  let pixel = 0
  for (let row = 0; row < RIG_SIZE; row++) {
    const f = (row % 4) * .25
    let k = (row >> 2) * stride
    let x = grid[k] + (grid[k + stride] - grid[k]) * f
    let y = grid[k + 1] + (grid[k + stride + 1] - grid[k + 1]) * f
    for (let col = 0; col < GRID; col++) {
      k += 2
      const endX = grid[k] + (grid[k + stride] - grid[k]) * f
      const endY = grid[k + 1] + (grid[k + stride + 1] - grid[k + 1]) * f
      const dx = (endX - x) * .25, dy = (endY - y) * .25
      for (let j = 0; j < 4; j++, x += dx, y += dy, pixel += 4) {
        if (x < 0 || x >= RIG_SIZE - 1 || y < 0 || y >= RIG_SIZE - 1) {
          out[pixel + 3] = 0
          continue
        }
        const a = x | 0, b = y | 0, fx = x - a, fy = y - b
        const i = 4 * (b * RIG_SIZE + a), h = i + RIG_SIZE * 4
        const tl = (1 - fx) * (1 - fy) * source[i + 3], tr = fx * (1 - fy) * source[i + 7]
        const bl = (1 - fx) * fy * source[h + 3], br = fx * fy * source[h + 7]
        const alpha = tl + tr + bl + br
        out[pixel + 3] = alpha
        if (alpha < .5) continue
        for (let c = 0; c < 3; c++) {
          out[pixel + c] = (tl * source[i + c] + tr * source[i + c + 4] +
            bl * source[h + c] + br * source[h + c + 4]) / alpha
        }
      }
    }
  }
}
