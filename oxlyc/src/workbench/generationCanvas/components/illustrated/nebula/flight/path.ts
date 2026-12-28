import { CatmullRomCurve3, MathUtils, Vector3 } from 'three'

// Camera survey points from Nebula Lab's Vesper nursery (seed 9732).
// Each row is eye XYZ, optical target XYZ, and tan(vertical half-FOV).
// Keep the actual path through the cavity, including its turn around the cluster.
const shots = [
  [0, 0, 2.6, 0, 0, 0, 0.34],
  [0.364, 0.142, 2.113, 0.152, 0.021, 0, 0.373],
  [0.842, 0.065, 1.384, 0.609, -0.073, 0.174, 0.415],
  [0.795, -0.003, 0.875, 0.536, -0.117, 0.247, 0.441],
  [0.474, 0.114, 0.669, 0.021, -0.208, 0.191, 0.462],
  [0.21, 0.145, 0.512, -0.313, -0.159, 0.226, 0.51],
  [-0.046, 0.092, 0.358, -0.464, -0.049, 0.19, 0.51],
  [-0.201, 0.147, 0.18, -0.59, 0.041, 0.058, 0.555],
  [-0.328, 0.242, -0.045, -0.662, 0.068, 0.055, 0.568],
  [-0.61, 0.197, -0.246, -0.62, 0.085, 0.049, 0.516],
  [-0.816, -0.04, -0.48, -0.511, 0.021, 0.013, 0.465],
  [-0.81, -0.106, -1.048, -0.34, 0, 0, 0.419],
  [-0.452, 0.039, -1.917, -0.12, 0.011, 0, 0.388],
  [0.3, 0.22, -2.84, 0, 0.02, 0, 0.387],
]

const track = (offset: number) =>
  new CatmullRomCurve3(
    shots.map((row) => new Vector3().fromArray(row, offset)),
    false,
    'catmullrom',
    0.46,
  )
const position = track(0)
const focus = track(3)
const up = new Vector3(0, 1, 0)
const bound = (value: number, low: number, high: number) =>
  Number.isFinite(value) ? MathUtils.clamp(value, low, high) : 0

export function flightPose(progress: number, mouseX: number, mouseY: number, zoom: number) {
  const p = bound(progress, 0, 1)
  const eye = position.getPoint(p)
  const target = focus.getPoint(p)
  const index = p * (shots.length - 1)
  const left = Math.min(shots.length - 2, Math.floor(index))
  const lens = MathUtils.lerp(shots[left][6], shots[left + 1][6], MathUtils.smoothstep(index - left, 0, 1))

  // Dolly along the optical axis, even after the path faces back towards +Z.
  // In the tight arc, let the lens take over smoothly to keep clear of the dust shelf.
  const forward = target.clone().sub(eye)
  const arm = forward.length()
  forward.normalize()
  const stops = Number.isFinite(zoom) && zoom > 0 ? Math.log2(MathUtils.clamp(zoom, 0.2, 3)) : 0
  const zoomTravel = 0.24 * Math.tanh(0.68 * stops)
  const dolly = zoomTravel * MathUtils.lerp(0.19, 1, MathUtils.smoothstep(arm, 0.35, 1.75))
  eye.addScaledVector(forward, arm * dolly)
  const tan = (lens * (1 - zoomTravel)) / (1 - dolly)

  // Local camera coordinates keep the pointer direction consistent on both sides.
  const right = forward.clone().cross(up).normalize()
  const lateral = right
    .clone()
    .cross(forward)
    .multiplyScalar(-bound(mouseY, -1, 1))
    .addScaledVector(right, bound(mouseX, -1, 1))
  const radius = arm * (1 - dolly) * tan
  eye.addScaledVector(lateral, radius * 0.04)
  target.addScaledVector(lateral, radius * 0.019)
  return { eye: eye.toArray(), target: target.toArray(), tan }
}

const oneWay = 52
const ramp = 0.85
// The integral of a smoothstep speed ramp has zero acceleration at both joins.
function distanceFromTurn(t: number) {
  if (t >= ramp) return t - ramp / 2
  const u = t / ramp
  return ramp * u * u * u * (1 - 0.5 * u)
}

// Redistribute a few seconds to the turn around the primary stars, where
// constant parameter speed would otherwise produce the fastest rotation.
const bend = (p: number) => p - 0.042 * Math.atan((p - 0.65) / 0.1)
const begin = bend(0),
  span = bend(1) - begin

function outbound(seconds: number) {
  if (seconds <= 0) return 0
  if (seconds >= oneWay) return 1
  const near = Math.min(seconds, oneWay - seconds)
  const t = distanceFromTurn(near) / (oneWay - ramp)
  return (bend(seconds <= oneWay / 2 ? t : 1 - t) - begin) / span
}

export function cruiseProgress(seconds: number) {
  if (!Number.isFinite(seconds)) return 0
  const phase = Math.abs(seconds) % (2 * oneWay)
  return outbound(phase <= oneWay ? phase : 2 * oneWay - phase)
}

// Only called on seeks. Bisection handles both zero-speed turning points.
export function cruiseSeconds(progress: number) {
  const p = bound(progress, 0, 1)
  if (p === 0 || p === 1) return p * oneWay
  let a = 0,
    b = oneWay
  for (let i = 0; i < 44; i++) {
    const mid = (a + b) / 2
    if (outbound(mid) < p) a = mid
    else b = mid
  }
  return (a + b) / 2
}
