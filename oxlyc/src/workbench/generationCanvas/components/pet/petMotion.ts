import type { PetPose } from './PetSprite'
import type { PetPoint } from './petPaths'

export type PetRigInput = {
  look?: PetPoint & { at: number }
  hold?: { dx: number; dy: number; cheek: number; travel: number }
}

export type PetAttention = {
  scene?: string
  guest?: string
  shuttle?: PetPoint
}

const clamp = (n: number, limit = 1) => Math.min(limit, Math.max(-limit, n))

// Damped joints. Integrate at small fixed bounds even on a busy board or
// after the window wakes up. Eyes lead the head, bows trail the shoulders.
function spring(frequency: number, damping: number) {
  let value = 0, speed = 0
  return (target: number, seconds: number) => {
    const count = Math.ceil(seconds * 120)
    const step = seconds / count
    for (let i = 0; i < count; i++) {
      speed += ((target - value) * frequency ** 2 - 2 * damping * frequency * speed) * step
      value += speed * step
    }
    return value
  }
}

function attention(now: number, input: PetRigInput, world: PetAttention) {
  if (input.hold?.cheek) return { x: -.9, y: .52, converge: 0 }
  if (world.guest === 'firefly') return { x: 0, y: .88, converge: .91 }
  if (world.guest === 'petal') return { x: .9, y: -.9, converge: 0 }
  const look = input.look
  const cursor = look && now - look.at < 2600 && !input.hold
  const target = cursor ? look : world.shuttle
  if (target) {
    const range = cursor ? 93 : 300
    return { x: Math.tanh(target.x / range), y: Math.tanh(target.y / (range * .72)), converge: 0 }
  }
  // A little curiosity between gestures. Never reset the pose on a blink.
  return { x: .3 * Math.sin(now * .0013), y: -.15 * Math.cos(now * .0017), converge: 0 }
}

export function createPetMotion() {
  const eyesX = spring(32, .83), eyesY = spring(32, .83), cross = spring(26, .8)
  const turn = spring(13, .74), nod = spring(12, .79)
  const pivot = spring(10, .42), locks = spring(8, .48), ribbon = spring(11, .43)
  const cheek = spring(23, .52), cheekY = spring(21, .53)
  let last = 0, start = 0, previous: PetPose | undefined
  let previousHold: PetRigInput['hold']
  let side = 0, dizzyUntil = 0
  return (now: number, pose: PetPose, input: PetRigInput, world: PetAttention) => {
    const dt = Math.min(.083, Math.max(.001, (now - last) * .001))
    last = now
    const hold = input.hold
    if (pose !== previous) {
      start = now
      // Preserve the pendulum and cheek tension when she changes expression.
      side = pose === 'land' ? previousHold?.cheek ?? 0 : hold?.cheek ?? 0
      previous = pose
    }
    const t = now * .001, age = (now - start) * .001
    const pulled = !!hold?.cheek
    const release = !!side && pose === 'land' && age < .16
    const mirror = side === 1 ? -1 : 1
    const vx = hold ? clamp((hold.dx - (previousHold?.dx ?? 0)) / (dt * 840)) * mirror : 0
    const vy = hold ? clamp((hold.dy - (previousHold?.dy ?? 0)) / (dt * 800)) : 0
    if (!hold) dizzyUntil = 0
    if (hold && hold.travel > 420 && hold.travel > Math.abs(hold.dx) * 1.5 && Math.abs(vx) > .7) {
      dizzyUntil = now + 780
    }
    previousHold = hold
    const target = attention(now, input, world)
    const gazeX = eyesX(target.x, dt), gazeY = eyesY(target.y, dt)
    const yaw = turn(target.x, dt), pitch = nod(target.y, dt)
    const wind = world.scene === 'foliage' || world.scene === 'wind' ? 1 : world.scene === 'daybreak' ? .83 : .26
    const breeze = wind * (Math.sin(t * 2.8) * .56 + Math.sin(t * 1.3) * .57)
    const swing = pivot(hold ? vx + .14 * Math.sin(t * 5.1) : 0, dt)
    const gust = breeze - .96 * swing - vx * .55
    const hair = locks(gust, dt), skirt = ribbon(gust * .79, dt)
    const pullX = cheek(pulled ? .8 + Math.min(.45, Math.hypot(vx, vy) * .5) - vx * .25 : 0, dt)
    const pullY = cheekY(pulled ? vy : 0, dt)
    return {
      age, t, gazeX, gazeY, yaw, pitch, converge: cross(target.converge, dt),
      hair: clamp(hair, 1.4), skirt: clamp(skirt, 1.2), swing: clamp(swing),
      breathe: Math.sin(t * 2.2), held: !!hold, side, release,
      tug: release ? Math.cos(age * 28) * Math.exp(-age * 10) * .96 - .52 : clamp(pullX, 1.5),
      tugY: clamp(pullY), kick: hold ? Math.sin(t * 13) : 0,
      dizzy: !!hold && dizzyUntil > now,
    }
  }
}

export type PetMotion = ReturnType<ReturnType<typeof createPetMotion>>
