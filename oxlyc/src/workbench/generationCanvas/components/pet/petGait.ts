import type { PetPoint } from './petPaths'
import { at, PET_SIZE } from './petStage'

const unit = 308 / PET_SIZE
const pi = Math.PI
const trips = new WeakMap<HTMLElement, { animation: Animation; gait: Gait; horizontal: number }>()
export type Gait = { steps: number; length: number; run: boolean }

// Distance and timing are in the unzoomed pet layer. Each half cycle travels
// one step. An integer count lets both feet come together at the destination.
export function planGait(distance: number, duration: number, run: boolean): Gait {
  const limit = run ? 162 : 91
  const minimum = Math.ceil(distance * unit / limit)
  const budget = Math.ceil(duration * (run ? .0048 : .0028))
  const steps = Math.max(1, Math.min(budget, Math.max(minimum, Math.round(distance / (run ? 49 : 24)))))
  return { steps, length: Math.min(distance / steps * unit, limit), run }
}

export function startTravel(actor: HTMLElement, path: PetPoint[], distance: number, duration: number,
  run: boolean, impact = false, scale = 1) {
  const animation = actor.animate(path.map(p => ({ transform: at(p) })), {
    duration, easing: impact ? 'cubic-bezier(.44,0,.77,.68)' : 'cubic-bezier(.24,.16,.76,.84)', fill: 'forwards',
  })
  // A diagonal trip needs the same number of steps, but only its horizontal
  // travel should move a planted shoe backwards in the side drawing.
  const horizontal = distance ? Math.min(1, Math.abs(path[path.length - 1].x - path[0].x) / distance) : 0
  trips.set(actor, { animation, gait: planGait(distance / scale, duration, run), horizontal })
  return animation
}

// Phase is measured in steps, centred on the planted foot. While that
// foot carries the weight it moves back exactly as far as the body advances.
// The other knee comes forward and the toe clears the floor before landing.
function foot(step: number, support: number, length: number, lift: number) {
  const local = (step + 1) % 2 - 1
  if (Math.abs(local) <= support) return { x: -length * local, y: 0, angle: 0 }
  const swing = (step % 2 - support) / (2 - support * 2)
  // Ease both lift and ankle rotation into contact. The recovery curve has
  // the same horizontal velocity as the planted foot at both ends.
  const arc = Math.sin(pi * swing) ** 2
  const lead = Math.cos(pi * swing)
  const angle = arc * (.1 + .69 * lead) * Math.min(1, lift / 10)
  const edge = swing * (1 - swing)
  const roll = edge * (1 - 2 * swing) * (1 - 4 * edge) ** 3
  // The ankle pivots closer to the heel. Lift the toe over the ground
  // during push-off, even when a short first step has very little lift.
  const clearance = (angle > 0 ? 36 : 19) * Math.abs(Math.sin(angle))
  return {
    x: -length * (support * lead + (2 - support * 2) * roll) - lift * .6 * arc,
    y: -Math.max(lift * arc * (1 + .22 * lead), clearance),
    angle,
  }
}

export function gaitFrame(gait: Gait, progress: number, horizontal = 1) {
  const { steps, length, run } = gait
  const step = Math.max(0, Math.min(1, progress)) * steps
  const ease = Math.min(1, step * 2, (steps - step) * 2, length / 50)
  const support = run ? .29 : .5
  const lift = (run ? 21 : 13) * ease
  const swing = Math.sin(pi * step)
  return {
    near: foot(step, support, length * horizontal, lift),
    far: foot(step + 1, support, length * horizontal, lift),
    arm: swing * (run ? .54 : .39) * ease,
    rise: (run ? 10 * swing ** 2 : 5 * Math.cos(pi * step) ** 2) * ease,
    lean: (run ? .105 : .024) * ease,
  }
}

// Keep the knee in front of the shin but above the ankle, even in the
// shortest skirt-to-shoe span. A gradual bend avoids a pop on toe-off.
export function legJoints(stride: ReturnType<typeof gaitFrame>, hip: number, rear: boolean) {
  const foot = rear ? stride.far : stride.near
  const hipX = 177 + (rear ? -3 : 3), hipY = hip - stride.rise
  const x = hipX + foot.x, y = 283 + foot.y
  const dx = x - hipX, dy = y - hipY
  const span = Math.hypot(dx, dy)
  const bend = Math.min(4 - foot.y * .62, dy * .41) * (dy / span) ** 2
  const kneeX = (x + hipX) / 2 + bend * dy / span
  const kneeY = (y + hipY) / 2 - bend * dx / span
  return { hipX, hipY, kneeX, kneeY, x, y, angle: foot.angle }
}

export function isPetTravelling(actor: HTMLElement) {
  return trips.get(actor)?.animation.playState === 'running'
}

export function currentStride(actor: HTMLElement) {
  const trip = trips.get(actor)
  if (!trip) return
  // Computed progress already contains the translation's easing. Reading
  // the animation clock avoids a synchronous layout read every frame.
  const progress = trip.animation.effect?.getComputedTiming().progress
  return progress == null ? undefined : gaitFrame(trip.gait, progress, trip.horizontal)
}
