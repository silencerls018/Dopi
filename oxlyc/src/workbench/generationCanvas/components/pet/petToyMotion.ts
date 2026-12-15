import type { Plaything } from './petPlaythings'
import type { PetPoint } from './petPaths'

export type ToySample = PetPoint & { offset: number; angle: number; squash: number }

// Height at a 1.2s throw, normal restitution, number of hops, fraction of
// time left to roll/settle, compression on first contact.
const material: Record<Plaything, {
  lift: number; rebound: number; hops: number; coast: number; softness: number
}> = {
  ball:  { lift: 86, rebound: .64, hops: 3, coast: .09, softness: .26 },
  duck:  { lift: 57, rebound: .36, hops: 2, coast: .15, softness: .21 },
  bunny: { lift: 70, rebound: .23, hops: 1, coast: .13, softness: .33 },
  train: { lift: 17, rebound: .16, hops: 1, coast: .43, softness: .08 },
  plane: { lift: 41, rebound: 0,   hops: 0, coast: .13, softness: .06 },
  top:   { lift: 42, rebound: .24, hops: 1, coast: .39, softness: .10 },
  block: { lift: 63, rebound: .28, hops: 2, coast: .14, softness: .09 },
  yarn:  { lift: 36, rebound: .32, hops: 2, coast: .33, softness: .17 },
}

const degrees = 180 / Math.PI
const clamp = (x: number) => Math.min(1, Math.max(0, x))

// Compute as if facing right. The parent mirrors the artwork for left throws.
// Keep full turns so interpolation rolls round objects forward all the way.
function tilt(item: Plaything, travel: number, air: number, ground: number) {
  const rock = Math.sin(ground * 4 * Math.PI) * (1 - ground) ** 2
  switch (item) {
    case 'ball': return travel * degrees / 17
    case 'yarn': return travel * degrees / 15
    case 'plane': return (-25 + 37 * air + Math.sin(air * 2 * Math.PI) * 8) * (1 - ground)
    case 'block': return 90 * air - 15 * rock
    case 'train': return -9 * Math.sin(air * Math.PI) + 4 * rock
    case 'duck': return -19 * Math.sin(air * Math.PI * 2) + 19 * rock
    case 'bunny': return 32 * Math.sin(air * Math.PI) - 23 * rock - ground * 9
    case 'top': return (1 - air) * 23 + Math.sin(ground * 8 * Math.PI) * (19 - 9 * ground) - 48 * ground ** 5
  }
}

/** Sample once in the unzoomed overlay. The collision checker and WAAPI use
 * the very same polyline, with explicit peaks, contacts and recovery frames. */
export function toyFlight(item: Plaything, start: PetPoint, end: PetPoint, duration: number): ToySample[] {
  const { lift, rebound, hops, coast, softness } = material[item]
  const height = Math.min(115, lift * Math.max(.62, (duration / 1200) ** 2))
  const peak = Math.max(26, Math.min(start.y, end.y) - height)
  // t = sqrt(2h/g). Express all times in the same units, then fit them
  // together to the requested duration without changing gravity mid-flight.
  const rise = Math.sqrt(start.y - peak), fall = Math.sqrt(end.y - peak)
  const contacts = [rise + fall]
  for (let i = 1; i <= hops; i++) contacts.push(contacts[i - 1] + 2 * fall * rebound ** i)
  const scale = (1 - coast) / contacts[hops]
  const apex = rise * scale
  const hits = contacts.map(time => time * scale)
  const first = hits[0]
  const frames = new Set<number>([apex])
  const count = Math.max(36, Math.min(46, Math.round(duration / 30)))
  for (let i = 0; i <= count; i++) frames.add(i / count)
  hits.forEach((time, i) => {
    frames.add(time)
    frames.add(time + Math.min(43 / duration, ((hits[i + 1] ?? 1) - time) * .36))
    if (i) frames.add((hits[i - 1] + time) / 2)
  })

  return [...frames].sort((a, b) => a - b).map(offset => {
    const air = clamp(offset / first)
    const ground = clamp((offset - first) / (1 - first))
    // Constant horizontal speed in flight, then rolling friction.
    const progress = clamp((offset - (1 - first) * ground ** 2 / 2) * 2 / (1 + first))
    const x = start.x + (end.x - start.x) * progress
    let y = offset < first ? peak + ((offset - apex) / scale) ** 2 : end.y
    let squash = 1
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i]
      const next = hits[i + 1]
      if (offset > hit && offset < next) y = end.y - (offset - hit) * (next - offset) / scale ** 2
      const ms = (offset - hit) * duration
      const strength = softness * rebound ** i
      if (ms >= -45 && ms < 0) squash -= strength * (1 + ms / 45) ** 2
      if (ms >= 0 && ms < 100) squash -= strength * Math.cos(ms * Math.PI / 50) * (1 - ms / 100) ** 2
    }
    const angle = tilt(item, Math.abs(x - start.x), air, ground)
    if (offset === 0) return { ...start, offset, angle, squash: 1 }
    if (offset === 1) return { ...end, offset, angle, squash: 1 }
    return { x, y, offset, angle, squash }
  })
}
