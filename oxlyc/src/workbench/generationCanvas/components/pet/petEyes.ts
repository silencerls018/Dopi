import type { PetMotion } from './petMotion'
import { type Drawing, RIG_SIZE } from './petSkin'

// Eye centres in each drawing, measured before articulation. A closed eye
// stays painted on the face. Open irises travel behind the original lashes.
type Eyes = readonly [number, number, number, number]
const eyes: Partial<Record<Drawing, Eyes>> = {
  idle: [124, 124, 176, 115], wave: [123, 124, 173, 112],
  carry: [127, 113, 177, 103], pinch: [135, 115, 191, 107],
  surprise: [135, 115, 191, 107], wink: [0, 0, 173, 113],
  pucker: [151, 112, 0, 0], think: [134, 111, 188, 97],
}

const opacity = (value: number) => Math.max(0, Math.min(1, value))
const white = [248, 245, 253], ink = [86, 64, 102]

export function tracksGaze(pose: Drawing) {
  return !!eyes[pose]
}

/** Extract just the open eye areas from the original cell once. Composite
 * two moving iris layers in drawing space before moving the head. */
export function faceTexture(pose: Drawing, art: Uint8ClampedArray<ArrayBuffer>, size = RIG_SIZE) {
  const pair = eyes[pose]
  if (!pair) return { sample: () => art, bounds: undefined }
  const scale = size / 308
  const face = art.slice()
  const mask: { index: number; x: number; y: number; inward: number; blend: number }[] = []
  let left = size, top = size, right = 0, bottom = 0
  for (const side of [0, 2]) {
    if (!pair[side]) continue
    const cx = pair[side] * scale, cy = pair[side + 1] * scale
    const x0 = Math.floor(cx - 14 * scale), x1 = Math.ceil(cx + 14 * scale)
    const y0 = Math.floor(cy - 10.8 * scale), y1 = Math.ceil(cy + 10.8 * scale)
    left = Math.min(left, x0)
    top = Math.min(top, y0)
    right = Math.max(right, x1)
    bottom = Math.max(bottom, y1)
    for (let j = y0; j < y1; j++) {
      for (let i = x0; i < x1; i++) {
        const x = (i + .5 - cx) / scale, y = (j + .5 - cy) / scale
        const blend = opacity(4.5 * (1 - (x / 14) ** 2 - (y / 10.8) ** 2))
        if (blend > 0) mask.push({ index: (j * size + i) * 4, x, y, inward: side ? -1 : 1, blend })
      }
    }
  }
  function sample(m: PetMotion) {
    const gazeX = m.gazeX * .8 + m.yaw * .2
    const gazeY = m.gazeY * .8 + m.pitch * .2
    for (const { index, x, y, inward, blend } of mask) {
      if (m.dizzy) {
        const wave = Math.hypot(x, y) * 1.06 - Math.atan2(y, x) - m.t * 10
        const swirl = opacity(.56 + Math.cos(wave) * 1.2)
        for (let c = 0; c < 3; c++) face[index + c] = white[c] + swirl * (ink[c] - white[c])
        continue
      }
      const dx = -(gazeX + m.converge * inward) * 4.1, dy = -gazeY * 2.85
      const u = dx * scale, v = dy * scale, ix = Math.floor(u), iy = Math.floor(v)
      const sx = u - ix, sy = v - iy
      const src = index + 4 * (iy * size + ix), below = src + size * 4
      const iris = opacity(5 * (1 - ((x + dx) / 10.9) ** 2 - ((y + dy) / 11.7) ** 2))
      for (let c = 0; c < 3; c++) {
        const upper = art[src + c] * (1 - sx) + art[src + 4 + c] * sx
        const lower = art[below + c] * (1 - sx) + art[below + 4 + c] * sx
        const color = white[c] * (1 - iris) + iris * (upper * (1 - sy) + lower * sy)
        face[index + c] = art[index + c] + (color - art[index + c]) * blend
      }
    }
    return face
  }
  return { sample, bounds: [left, top, right - left, bottom - top] as const }
}
