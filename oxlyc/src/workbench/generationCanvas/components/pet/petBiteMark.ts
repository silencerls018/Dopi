import type { Snack } from './petGnaw'

type Point = [depth: number, offset: number]

// Coordinates run along the card edge, from the top of the notch to the
// bottom. Both ends must touch the outer edge, even for the heart.
const heart: Point[] = [
  [0, -.63], [.08, -.89], [.26, -1.05], [.53, -1.1], [.8, -1.01], [1, -.76],
  [1.2, -1.01], [1.47, -1.1], [1.74, -1.05], [1.92, -.89], [2, -.63], [1.96, -.32],
  [1.8, 0], [1, .94], [.2, 0], [0, -.2],
]
const crunchy: Point[] = [
  [0, -2], [.47, -1.86], [.71, -1.51], [1.15, -1.58], [1.36, -1.2],
  [1.2, -.82], [1.72, -.74], [1.89, -.22], [1.54, .06], [1.76, .43],
  [1.43, .92], [.98, 1.03], [1.02, 1.38], [.46, 1.71], [0, 1.76],
]

function scallops(width: number, height: number, teeth: number, dip: number): Point[] {
  return Array.from({ length: 31 }, (_, i) => {
    const t = (i - 15) / 15
    const tooth = (1 - Math.cos(t * teeth * Math.PI)) / 2
    return [width * Math.sqrt(1 - t * t) * (1 - dip * tooth), height * t]
  })
}

const outlines: Record<Snack, Point[]> = {
  sneak: scallops(1.17, 1.55, 3, .36),
  crunch: crunchy,
  gulp: scallops(2.25, 2.27, 5, .1),
  heart,
}

/** The caller caps radius in node-local units. Keep the same tooth marks
 * on successive closures, cutting deeper without stretching beyond 2.5r. */
export function biteMark(snack: Snack, count: number, radius: number): Point[] {
  const depth = radius * (.76 + .08 * Math.min(3, Math.max(0, count - 1)))
  return outlines[snack].map(([x, y]) => [x * depth, y * radius])
}
