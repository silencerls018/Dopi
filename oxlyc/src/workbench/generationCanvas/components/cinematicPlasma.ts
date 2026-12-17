import type { ConnectionBrush } from './connectionBrush'
import { variation } from './connectionComposition'

type Pen = CanvasRenderingContext2D
type Point = { x: number; y: number }
type Channel = Pick<ConnectionBrush, 'length' | 'at' | 'phase' | 'dark' | 'time'>
type Random = (index: number) => number

// Secondary strikes can sample the last presented filament without DOM writes.
export const filmTimes = new WeakMap<HTMLCanvasElement, number>()

// A continuous, seeded displacement field. All its octaves live in arc
// coordinates, so zooming or moving a port doesn't roll a new bolt.
function noise(random: Random, i: number, u: number) {
  const k = Math.floor(u)
  return 2 * (random(i + k) * (1 - u + k) + random(i + k + 1) * (u - k)) - 1
}

// Interpolate consecutive ionisation paths. The broad channel drifts while
// smaller features break down several times faster. Avoid frame-rate noise.
function evolving(random: Random, clock: number): Random {
  const step = Math.floor(clock)
  const u = clock - step
  const blend = u * u * (3 - 2 * u)
  const base = step * 8192
  return i => (1 - blend) * random(base + i) + blend * random(base + 8192 + i)
}

export function filament(phase: number, time: number) {
  const random = (i: number) => variation(phase, i)
  const clock = time * (.9 + random(487) * .22)
  const drift = evolving(random, clock * 2.9 + phase)
  const kink = evolving(random, clock * 6.7 + phase)
  const fine = evolving(random, clock * 13.3 + phase)
  return (t: number) => {
    const rough = 10.8 * noise(drift, 0, t * 8) + 5.8 * noise(kink, 12, t * 21) +
      3.6 * noise(kink, 40, t * 54) + 1.9 * noise(fine, 100, t * 119) + 1.1 * noise(fine, 225, t * 251)
    return Math.min(1, t * 9, (1 - t) * 9) * Math.max(-11, Math.min(11, rough))
  }
}

export function filmOffset(length: number, phase: number, t: number, time = 0) {
  return Math.min(1, length / 145) * filament(phase, time)(t)
}

function corona(c: Pen, p: Point, r: number, tint: string, energy: number) {
  const halo = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
  halo.addColorStop(0, tint + 'ff')
  halo.addColorStop(.16, tint + '8a')
  halo.addColorStop(.48, tint + '29')
  halo.addColorStop(1, tint + '00')
  c.globalAlpha = energy
  c.fillStyle = halo
  c.fillRect(p.x - r, p.y - r, r * 2, r * 2)
}

function expose(c: Pen, width: number, color: string, energy: number) {
  c.lineWidth = width
  c.globalAlpha = Math.min(1, energy)
  c.strokeStyle = color
  c.stroke()
}

function trace(c: Pen, line: Point[], first: number, last: number) {
  c.beginPath()
  c.moveTo(line[first].x, line[first].y)
  for (let i = first + 1; i <= last; i++) c.lineTo(line[i].x, line[i].y)
}

// The return stroke has a small, overexposed attachment point. Blue-violet
// scatter drifts out farther than the cold white core. Keep the lens streak
// horizontal in screen space even when a wire runs almost vertically.
function junction(c: Pen, p: Point, scale: number, dark: boolean, energy: number) {
  const width = scale * 52
  const tint = dark ? '#68baff' : '#3466bf'
  const flare = c.createLinearGradient(p.x - width, p.y, p.x + width, p.y)
  flare.addColorStop(0, tint + '00')
  flare.addColorStop(.38, tint + '6c')
  flare.addColorStop(.5, '#efffff')
  flare.addColorStop(.62, tint + '6c')
  flare.addColorStop(1, tint + '00')
  c.globalAlpha = energy * .7
  c.fillStyle = flare
  c.fillRect(p.x - width, p.y - .47, width * 2, .94)
  corona(c, p, scale * 36, dark ? '#284dff' : '#423eca', .43 * energy)
  corona(c, p, scale * 14, dark ? '#7ddfff' : '#6089ff', .74 * energy)
  corona(c, p, scale * 5.5, '#ecffff', energy)
  corona(c, p, scale * 2.9, '#ffffff', energy)
}

// Streamers are rooted in a particular sample of the conductor. Their
// tails thin and lose charge before reaching a neighbouring circuit.
function fork(c: Pen, b: Channel, root: Point, index: number, count: number, n: number,
  scale: number, energy: number, random: Random, reach: number) {
  const k = 500 + n * 160
  const sign = index < count * .38 || (index < count * .62 && random(k) > .48) ? 1 : -1
  const side = (n % 2 ? -1 : 1) * (random(26) > .5 ? 1 : -1)
  const span = reach * sign * Math.min(b.length * (.12 + .24 * random(k + 1)), 37 + random(k + 2) * 112)
  const height = side * (n < 3 ? 20 + 27 * random(k + 3) : 8 + 13 * random(k + 4)) * scale * reach
  const start = b.length * index / count
  const p = b.at(start)
  const initial = (root.y - p.y) * Math.cos(p.angle) - (root.x - p.x) * Math.sin(p.angle)
  const line = [root]
  const steps = Math.min(48, 7 + Math.ceil(Math.abs(span) / 2.5))
  const ripple = evolving(random, b.time * 8.7)
  const rejoin = n === 1 || n === 4
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const f = noise(ripple, k + 8, t * 5) * 6.2 + noise(ripple, k + 20, t * 13) * 2.8 +
      noise(ripple, k + 40, t * 35) * 1.6
    const rise = rejoin ? Math.sin(t * Math.PI) : t ** .77
    const offset = initial * (1 - t) + height * rise + scale * f * Math.min(1, t * 9)
    line.push(b.at(start + span * t, offset))
  }
  const ink = b.dark ? '#639fff' : '#3649b4'
  const power = energy * (.68 + random(k + 6) * .31)
  trace(c, line, 0, steps)
  expose(c, 4.5 * scale, '#485cff', .13 * power)
  expose(c, 1.9 * scale, '#7571ff', .34 * power)
  expose(c, .93 * scale, ink, power)
  trace(c, line, 0, Math.floor(steps * .67))
  expose(c, .76 * scale, b.dark ? '#d2eeff' : '#3947bf', .86 * power)
  if (n >= 4 || scale < .54) return
  for (let j = 0; j < 2; j++) {
    const arm = Math.floor(steps * (.22 + .3 * j + .16 * random(k + 78 + j)))
    const origin = line[arm]
    const a = Math.atan2(line[arm + 1].y - origin.y, line[arm + 1].x - origin.x) + side * (.48 + .55 * j)
    const armLength = Math.min(Math.abs(span) * .34, 12 + 32 * random(k + 81 + j))
    c.beginPath()
    c.moveTo(origin.x, origin.y)
    for (let i = 1; i <= 11; i++) {
      const s = armLength * i / 11, d = scale * (ripple(k + 90 + j * 15 + i) - .5) * 4.2
      c.lineTo(origin.x + s * Math.cos(a) - d * Math.sin(a), origin.y + s * Math.sin(a) + d * Math.cos(a))
    }
    expose(c, .58 * scale, b.dark ? '#948cff' : '#414bc6', power * .65)
  }
}

function contact(c: Pen, p: Point, a: number, dark: boolean, scale: number, energy: number, seed: Random, time: number) {
  corona(c, p, 29 * scale, dark ? '#378aff' : '#3550e0', .48 * energy)
  corona(c, p, 10 * scale, dark ? '#88e5ff' : '#008dff', .92 * energy)
  corona(c, p, 4 * scale, '#ffffff', energy)
  // Tiny incandescent flecks break away from the contact in a narrow cone.
  for (let i = 0; i < 9; i++) {
    const cycle = time * (1.8 + 1.6 * seed(i + 16)) + seed(i + 47)
    const age = cycle % 1
    const angle = a + (seed(i + Math.floor(cycle) * 113) - .5) * 2.4
    const r = (3 + age * (9 + 29 * seed(i + 16))) * scale
    const w = (.5 + seed(i + 30) ** 2 * 5) * scale
    c.beginPath()
    c.moveTo(p.x + Math.cos(angle) * r, p.y + Math.sin(angle) * r)
    c.lineTo(p.x + Math.cos(angle) * (r + w), p.y + Math.sin(angle) * (r + w))
    expose(c, .78 * scale, i % 4 ? (dark ? '#cdedff' : '#1855be') : (dark ? '#ffc888' : '#c96b35'),
      energy * (1 - age * age))
  }
}

// The near-white channel is subpixel wide.
// Broader layers model scattered light without a full-viewport blur pass.
export function paintFilmArc(c: Pen, b: Channel, opacity: number, transient = false) {
  const { length, phase, dark, at, time } = b
  if (!(length > 0) || !Number.isFinite(length) || !(opacity > 0)) return
  const energy = Math.min(1, opacity)
  const random = (i: number) => variation(phase, i)
  const offsetAt = filament(phase, time)
  const current = evolving(random, time * 7.2)
  const count = Math.min(380, Math.max(12, Math.ceil(length / 1.75)))
  const scale = Math.min(1, .26 + length / 240) * (transient ? .77 : 1)
  const amplitude = Math.min(1, length / 145) * (transient ? .64 : 1)
  const line: Point[] = []
  for (let i = 0; i <= count; i++) {
    const t = i / count
    line.push(at(length * t, amplitude * offsetAt(t)))
  }
  c.save()
  c.lineJoin = c.lineCap = 'round'
  const scatter = dark ? '#114bff' : '#3d40b3'
  const cloudCount = Math.min(33, Math.ceil(length / 17))
  for (let i = 0; i < cloudCount; i++) {
    const t = (i + random(3700 + i)) / cloudCount
    const p = line[Math.round(count * t)]
    corona(c, p, (14 + 36 * random(3900 + i)) * scale, i % 3 ? scatter : '#623ffd',
      (.065 + .17 * current(4000 + i)) * energy * (dark ? 1 : .57))
  }
  const forks = Math.min(transient ? 3 : 9, Math.floor(length / 48))
  const focus = .5 + .22 * noise(random, 3100, time * 1.7)
  for (let i = 0; i < forks; i++) {
    // Stagger each leader's rapid extension and longer decay. Only replace
    // a secondary branch after its charge has dissipated.
    const cycle = time * (1.1 + random(2950 + i) * 1.9) + random(2900 + i)
    const age = cycle % 1
    const life = Math.min(1, age * 6, (1 - age) * 2)
    const power = transient ? 1 : i === 0 ? .65 + .35 * life : life
    if (power < .06) continue
    const seed = i ? (k: number) => random(k + Math.floor(cycle) * 173) : random
    const index = Math.round(count * (i === 0 ? focus : .1 + .8 * seed(3000 + i)))
    fork(c, b, line[index], index, count, i, scale, energy * power, seed, .3 + .7 * power)
  }
  if (!transient && length > 150 && length < 2400) {
    // Fine leaders weave around the brighter central channel.
    for (let n = 0; n < 3; n++) {
      const k = 5000 + 128 * n
      const span = Math.min(length * .42, 164) * (.6 + .4 * random(k))
      const centre = length * (n === 0 ? focus : .25 + .5 * random(k + 1))
      c.beginPath()
      for (let j = 0; j <= 58; j++) {
        const t = j / 58
        const d = centre + (t - .5) * span
        const offset = (n % 2 ? -1 : 1) * Math.sin(t * Math.PI) *
          (5.6 + 5.4 * noise(current, k + 4, t * 9) + 2.6 * noise(current, k + 20, t * 38))
        const p = at(d, amplitude * (offsetAt(d / length) + offset))
        c.lineTo(p.x, p.y)
      }
      expose(c, 2, dark ? '#2b78ff' : '#5941e0', .3 * energy)
      expose(c, .76, dark ? '#c9f4ff' : '#474ae0', .87 * energy)
    }
  }
  trace(c, line, 0, count)
  expose(c, 18 * scale, scatter, .075 * energy)
  expose(c, 9.4 * scale, scatter, .18 * energy)
  expose(c, 5.6 * scale, dark ? '#355dff' : '#4538ae', .26 * energy)
  expose(c, 3.35 * scale, dark ? '#3484ff' : '#2447dc', .65 * energy)
  expose(c, 2.06 * scale, dark ? '#80ccff' : '#3991ff', .94 * energy)
  expose(c, Math.max(.6, 1.28 * scale), dark ? '#f9ffff' : '#e8fbff', energy)
  const hot = Math.min(9, Math.floor(length / 46))
  for (let i = 0; i < hot; i++) {
    const h = Math.round((i + .15 + .7 * random(3400 + i)) * count / hot)
    const intensity = energy * (.22 + .77 * current(3450 + i))
    corona(c, line[h], (7 + 16 * random(3500 + i)) * scale, dark ? '#49a7ff' : '#1759ff', intensity * .55)
    trace(c, line, Math.max(0, h - 2), Math.min(count, h + 3))
    expose(c, 1.55 * scale, '#ffffff', intensity)
  }
  if (!transient && length > 116) {
    junction(c, line[Math.round(count * focus)], scale, dark, energy * (.36 + .64 * current(3300)))
    // A short return stroke runs back down the existing path. It brightens
    // a section of the filament rather than floating over it like a bead.
    const cycle = time * (.84 + .6 * random(3301)) + phase
    const u = (cycle % 1) * 2.2
    if (u < 1.25) {
      const start = Math.round(count * Math.max(0, u - .25)), end = Math.round(count * Math.min(1, u))
      const reverse = random(3600 + Math.floor(cycle)) > .5
      trace(c, line, reverse ? count - end : start, reverse ? count - start : end)
      expose(c, 11 * scale, dark ? '#478fff' : '#2654fa', .16 * energy)
      expose(c, 3.4 * scale, dark ? '#90ecff' : '#589dff', .58 * energy)
      expose(c, 1.8 * scale, '#ffffff', energy)
    }
  }
  if (!transient) contact(c, line[0], at(0).angle, dark, scale, energy, i => random(4100 + i), time)
  contact(c, line[count], at(length).angle + Math.PI, dark, scale, energy, i => random(4200 + i), time)
  c.restore()
}

export function paintStrike(c: Pen, from: Point, to: Point, seed: number, dark: boolean, strength: number, time = 0) {
  const dx = to.x - from.x, dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < .5) return
  const angle = Math.atan2(dy, dx)
  const at = (d: number, offset = 0) => ({
    x: from.x + (dx * d - dy * offset) / length, y: from.y + (dy * d + dx * offset) / length, angle,
  })
  paintFilmArc(c, { at, phase: seed, length, dark, time }, strength, true)
}
