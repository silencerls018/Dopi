import * as T from 'three'

// The artwork is authored in this coordinate space, independent of the drawing buffer.
export const W = 2999
export const H = 1687
export const F = 3460
export const tau = Math.PI * 2
export function smooth(a: number, b: number, x: number) {
  return T.MathUtils.smoothstep(x, a, b)
}

export function canvasContext(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Daybreak requires a 2D context for its texture maps')
  return context
}

export function createMotion() {
  return {
    clockRad: { value: 0 },
    looking: { value: new T.Vector2() },
    motion: { value: new T.Vector2() },
    close: { value: 0 },
    wind: { value: 0 },
  }
}

export type Motion = ReturnType<typeof createMotion>
export type Random = () => number
