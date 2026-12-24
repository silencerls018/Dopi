import type { PetPose } from './PetSprite'
import type { PetMotion } from './petMotion'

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

/** A gesture may move only its own painted area. The eyes are composited
 * separately. A still pose, including the hair and clothes, maps 1:1. */
export function skin(grid: Float32Array, pose: Drawing, m: PetMotion, size = RIG_SIZE) {
  const cheek = (m.held || m.release) &&
    (pose === 'pinch' || pose === 'squish' || pose === 'pucker' || pose === 'surprise')
  const cheekX = pose === 'pucker' ? 72 : 84
  // Two waves from the wrist, easing back to the drawn resting pose.
  const angle = pose === 'wave' && m.age < 1.25
    ? .16 * Math.sin(m.age * Math.PI * 3.2) * ramp(m.age / .17) * ramp((1.25 - m.age) / .3)
    : 0
  const cos = Math.cos(angle), sin = Math.sin(angle)
  let i = 0
  for (let y = 0; y <= 308; y += STEP) {
    for (let x = 0; x <= 308; x += STEP) {
      let u = x, v = y
      if (cheek) {
        // The source is already stretched. Keep the eyes above the grip fixed.
        const flesh = oval((x - cheekX) / 45, (y - 142) / 18) * ramp((y - 127) / 12)
        u += flesh * (pose === 'pucker' ? 8 : 11) * m.tug
        v -= flesh * m.tugY * 3.5
      } else if (angle) {
        // Rotate the palm as one piece. Only the narrow boundary near
        // the cuff blends back into the untouched drawing.
        const hand = ramp((31 - Math.hypot(x - 89, y - 157)) / 14) * ramp((115 - x) / 9)
        const dx = x - 98, dy = y - 171
        u += hand * ((cos - 1) * dx + sin * dy)
        v += hand * ((cos - 1) * dy - sin * dx)
      }
      grid[i++] = u * size / 308
      grid[i++] = v * size / 308
    }
  }
}

// Rasterize the continuous grid with bilinear texture sampling, without
// allocating paths per triangle or introducing seams in translucent strands.
export function drawSkin(grid: Float32Array, source: Uint8ClampedArray, out: Uint8ClampedArray, size = RIG_SIZE) {
  const stride = (GRID + 1) * 2
  const samples = size / GRID
  const step = 1 / samples
  let pixel = 0
  for (let row = 0; row < size; row++) {
    const f = (row % samples) * step
    let k = Math.floor(row / samples) * stride
    let x = grid[k] + (grid[k + stride] - grid[k]) * f
    let y = grid[k + 1] + (grid[k + stride + 1] - grid[k + 1]) * f
    for (let col = 0; col < GRID; col++) {
      k += 2
      const endX = grid[k] + (grid[k + stride] - grid[k]) * f
      const endY = grid[k + 1] + (grid[k + stride + 1] - grid[k + 1]) * f
      const dx = (endX - x) * step, dy = (endY - y) * step
      for (let j = 0; j < samples; j++, x += dx, y += dy, pixel += 4) {
        if (x < 0 || x >= size - 1 || y < 0 || y >= size - 1) {
          out[pixel + 3] = 0
          continue
        }
        const a = x | 0, b = y | 0, fx = x - a, fy = y - b
        const i = 4 * (b * size + a), h = i + size * 4
        // Most of the sheet is either solid paint or empty space. Reserve
        // alpha-weighted sampling for soft edges, ribbons and strands.
        const p = source[i + 3], q = source[i + 7], r = source[h + 3], s = source[h + 7]
        if ((p | q | r | s) === 0) {
          out[pixel + 3] = 0
          continue
        }
        if ((p & q & r & s) === 255) {
          out[pixel + 3] = 255
          for (let c = 0; c < 3; c++) {
            const top = source[i + c] + fx * (source[i + c + 4] - source[i + c])
            const bottom = source[h + c] + fx * (source[h + c + 4] - source[h + c])
            out[pixel + c] = top + fy * (bottom - top)
          }
          continue
        }
        const tl = (1 - fx) * (1 - fy) * p, tr = fx * (1 - fy) * q
        const bl = (1 - fx) * fy * r, br = fx * fy * s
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
