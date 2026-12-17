import type { ConnectionBrush } from './connectionBrush'
import { floralEmblem } from './connectionFloralEmblems'
import { dot, mark, silk as satin, type Pen } from './connectionInk'

type Style = 'heart' | 'crimson' | 'kitten'
type Point = { x: number; y: number }
type StrandSample = { p: Point; u: Point; x: number; y: number; over: boolean }
const tau = Math.PI * 2

function bead(c: Pen, gold: boolean) {
  dot(c, 0, 0, 3.1, gold ? '#a44b16' : '#cc6790')
  dot(c, 0, 0, 2.65, gold ? satin(c, -2, 2, '#fffcda', '#ffda71', '#c77522')
    : satin(c, -2, 3, '#fffdf8', '#ffe4eb', '#da98cd'))
  dot(c, -.67, -1, .93, '#fff')
}

function glint(c: Pen) {
  mark(c, 'M-5 0Q0 0 0 -7Q0 0 5 0Q0 0 0 7Q0 0 -5 0Z', '#fffde5', '#fff7d6', .45)
}

// The visible cord is also the warp. A lifted strand passes over/under it
// at alternate crossings. Keep the number of samples independent of zoom.
function weave(c: Pen, b: ConnectionBrush, art: Style) {
  const { focal, length, seed, time, room, dark } = b
  const pink = art === 'heart', red = art === 'crimson'
  const start = Math.max(0, focal - 485), end = Math.min(length, focal + 485)
  const span = end - start, drawn = Math.min(b.progress * length, end)
  if (span < 44 || drawn <= start) return
  const turns = Math.min(4.3, .72 + span / (pink ? 280 : 215) + .28 * seed(1))
  const amp = Math.min(1, span / 200) * (.42 + room * .58)
  const beat = time * .94 + b.phase * tau
  const samples = Math.min(124, Math.ceil(span / 4.5))
  const strand: StrandSample[] = []
  for (let i = 0; i <= samples; i++) {
    const d = Math.min(start + span * i / samples, drawn)
    const t = (d - start) / span
    const fade = Math.min(1, t * 6, (1 - t) * 6)
    const phase = (d - focal) / span * tau * turns
    const angle = phase + Math.sin(phase * .67) * .38 + .33 * Math.sin(beat + t * 5)
    const height = Math.sin(angle) * fade * amp * (.77 + .23 * Math.cos(t * tau * 1.8 + beat * .41))
    const width = Math.abs(Math.cos(angle * .72 + b.phase)) * fade
    const p = b.at(d)
    const lift = height * (pink ? 10 : red ? 7.6 : 4.4)
    const nx = -Math.sin(p.angle), ny = Math.cos(p.angle)
    const u = { x: p.x + nx * lift, y: p.y + ny * lift }
    const r = (pink ? .75 + width * 2.5 : red ? .75 + width * .65 : .67) * fade
    strand.push({ p, u, x: -nx * r, y: -ny * r, over: Math.cos(angle) > 0 })
    if (d === drawn) break
  }
  const first = strand[0].p, last = strand[strand.length - 1].p
  const shimmer = c.createLinearGradient(first.x, first.y, last.x, last.y)
  const stops = pink ? ['#d1438600', '#ff80aec4', '#ffe3fd', '#e457ad', '#fff5fa', '#fe698fbd', '#fc9cbf00']
    : red ? ['#cc001d00', '#fa3b2e', '#ae0423', '#ff5338', '#bf001a', '#ff3427', '#c01c0300']
      : ['#d5764d00', '#eda064', '#ffcc89', '#e2784c', '#ffa382', '#feba65', '#f4955400']
  stops.forEach((color, i) => shimmer.addColorStop(i / (stops.length - 1), color))
  const edge = pink ? (dark ? '#ff98c8' : '#c24283') : red ? '#e5132b' : '#d67b4a'
  const shine = pink ? '#fff5fee6' : red ? '#ffcf63' : '#fff3c4'
  // Split at the outside of each loop. The same lifted strand alternates
  // behind and in front of the central warp without gaps at the crossings.
  const pass = (front: boolean) => {
    c.beginPath()
    for (let i = 1; i < strand.length; i++) {
      const { u, over } = strand[i]
      if (over !== front) continue
      const prev = strand[i - 1]
      if (i === 1 || prev.over !== front) c.moveTo(prev.u.x, prev.u.y)
      c.lineTo(u.x, u.y)
    }
    c.strokeStyle = edge
    c.lineWidth = red ? 2.25 : 1.55
    c.stroke()
    c.strokeStyle = shine
    c.lineWidth = .74
    c.stroke()
  }
  pass(false)
  // Make the satin narrow edge-on, then widen into the next twist.
  c.beginPath()
  for (const { p, x, y } of strand) c.lineTo(p.x + x, p.y + y)
  for (let i = strand.length - 1; i >= 0; i--) {
    const { p, x, y } = strand[i]
    c.lineTo(p.x - x, p.y - y)
  }
  c.fillStyle = shimmer
  c.fill()
  c.beginPath()
  for (const { p, x, y } of strand) c.lineTo(p.x + x, p.y + y)
  c.strokeStyle = shine
  c.lineWidth = pink ? .86 : .54
  c.stroke()
  pass(true)
}

function heart(c: Pen, dark: boolean, beat: number) {
  const outline = 'M0 -6C-7 -17 -19 -9 -13 1C-11 5 -4 9 0 13C5 9 11 5 13 0C18 -11 6 -16 0 -6Z'
  mark(c, outline, satin(c, -10, 13, '#ffd8f2e6', '#ff78aabf', '#cf2a7cca'), dark ? '#ffd5ec' : '#c3386c', 1.25)
  mark(c, 'M-12 -2L-7 -7L0 -4L-5 3L-11 1Z M0 -4L8 -8L5 1L-5 3Z', '#fff5fb47')
  mark(c, 'M-5 3L5 1L0 11Z M6 3L11 -3Q13 0 6 3Z', '#ffcaed88')
  mark(c, 'M0 11L-5 3L-11 1Z M5 1L0 11L11 0Z', '#fc5591ae')
  const fold = satin(c, -4, 9, '#ffa2c2', '#ffdcfa', '#fa629d')
  mark(c, 'M-22 0Q-14 -2 -8 3L0 12C-10 9 -10 1 -22 0Z M0 12C8 3 9 -3 22 0Q12 0 7 7Z', fold, '#ffb3e5', .66)
  mark(c, 'M-12 -4Q-11 -10 -5 -9M3 -7Q8 -12 11 -6M-10 3Q-4 7 0 12M3 8Q8 6 11 1', null, '#fffafb', 1.45)
  dot(c, -9, -4, 1.3, '#fffbfb')
  c.translate(10, -7)
  const s = .5 + .42 * Math.max(0, Math.cos(beat)) ** 5
  c.scale(s, s)
  glint(c)
}

function knot(c: Pen, dark: boolean, t: number) {
  const ruby = satin(c, -12, 8, '#ff8562', '#ff2038', '#b60029')
  const gold = satin(c, -10, 10, '#ffecaa', '#ffb63b', '#ec8116')
  // Suspended from the bottom bight; the long threads lag behind the cap.
  c.save()
  c.translate(0, 7)
  c.rotate(.14 * Math.sin(t) + .05 * Math.sin(t * 1.8))
  mark(c, 'M-2 4Q-2 10 -5 16L-2 15L0 16L1 12L2 16L5 15Q2 10 2 4Z',
    satin(c, 3, 16, '#ff8b4c', '#fa2233', '#b60920'), dark ? '#ffa44d' : '#c4211f')
  mark(c, 'M-1 5Q-1 12 -3 14M1 5Q1 11 3 14M0 5L0 12', null, '#ffb66c')
  mark(c, 'M-2 3L-2 6H2V3Z', gold, '#ffdf88')
  c.restore()
  // A single four-lobed endless cord, with bridges lifted at the crossings.
  const cord = 'M0 -8C-10 -17 10 -17 0 -8L-9 1C-18 10 -18 -10 -9 -1L0 8C7 15 -7 15 0 8L9 -1C18 -10 18 10 9 1Z'
  const lattice = 'M-8 -3L-3 -8L8 3L3 8Z M-8 3L3 -8L8 -3L-3 8Z'
  mark(c, cord, null, dark ? '#ffb560' : '#9d1027', 3.6)
  mark(c, cord, null, ruby, 2.35)
  mark(c, lattice, null, '#7c0822', 3.1)
  mark(c, lattice, null, ruby, 1.95)
  mark(c, 'M-9 1L-2 -6M0 -8L7 -1M9 -1L2 6M0 8L-7 1', null, '#830523', 3.32)
  mark(c, 'M-9 1L-2 -6M0 -8L7 -1M9 -1L2 6M0 8L-7 1', null, '#ff3c35', 2.5)
  mark(c, 'M-8 0L-3 -5M1 -7L6 -2M8 0L3 5M-1 7L-6 2M-14 -2L-12 -3M12 -3L14 -2M-2 -13L1 -14', null, '#ffce75', .95)
  bead(c, true)
}

function paw(c: Pen, edge: string) {
  mark(c, 'M-3 -2Q-2 -5 0 -4Q2 -5 3 -2Q6 3 3 4L0 3L-3 4Q-6 3 -3 -2Z', '#fff2dc', edge)
  mark(c, 'M-2 2Q-3 0 0 -1Q3 0 2 2Z', '#ed8f87')
  for (let i = -1; i <= 1; i++) dot(c, i * 2.1, -2 + Math.abs(i) * .8, .85, '#ffb3a4')
}

function yarn(c: Pen, t: number, reach: number, dark: boolean) {
  const swing = Math.sin(t * 2) * (.12 + .24 * reach)
  c.save()
  c.rotate(swing)
  mark(c, 'M0 -1Q-1 6 0 11', null, dark ? '#ffb394' : '#cf6a58', 1.1)
  c.translate(0, 15)
  c.rotate(-swing * 2)
  mark(c, 'M1 2C-1 8 6 6 8 4', null, '#f88f89', 1.3)
  dot(c, 0, 0, 5.75, '#bb4b48')
  dot(c, 0, 0, 5.3, satin(c, -5, 5, '#ffddc1', '#fc9192', '#d3486c'))
  mark(c, 'M-3 -4Q-1 1 5 1M-1 -5Q1 -1 5 -1M-5 0Q-2 0 -1 -2M-4 3Q-1 2 1 0M-1 5Q2 4 3 1', null, '#ffe1bd', 1)
  c.restore()
}

function kitten(c: Pen, b: ConnectionBrush, slope: number) {
  const { dark, time, phase, seed } = b
  const mirror = seed(3) > .52 ? -1 : 1
  const t = phase * tau + time * 1.5
  const reach = Math.max(0, Math.cos(t - .9)) ** 6
  const stretch = Math.max(0, Math.cos(t * .56 + 2)) ** 9
  const edge = dark ? '#ba7551' : '#9a5b40'
  const cream = satin(c, -12, 2, '#ffc98f', '#fffbef', '#ffd8aa')
  c.scale(mirror, 1)
  c.save()
  c.translate(-14, 0)
  c.rotate(-slope * mirror)
  yarn(c, t, reach, dark)
  c.restore()
  // The striped tip curls back onto the thread while the haunch stretches.
  c.save()
  c.translate(12 + 2 * stretch, -4)
  c.rotate(.16 * Math.sin(t * 1.27))
  const curl = 'M-2 1C8 4 4 -10 12 -8C19 -6 15 6 21 4'
  mark(c, curl, null, edge, 6.1)
  mark(c, curl, null, '#ffbe78', 4.7)
  mark(c, 'M5 0L7 1M7 -5L10 -3M12 -9L11 -6M15 -5L13 -3', null, '#d57943', 1.7)
  mark(c, 'M17 2Q18 5 21 4', null, '#fff4d8', 4.4)
  c.restore()
  c.save()
  c.scale(1 + .14 * stretch, 1 - .08 * stretch + .035 * Math.cos(t * 2))
  mark(c, 'M-9 1Q-9 -10 2 -12C13 -15 20 -9 17 -3Q17 2 9 2Z', cream, edge, 1)
  mark(c, 'M1 -11Q13 -15 16 -7Q9 -8 7 -4C2 -5 5 -10 1 -11Z', '#ffbb6e')
  mark(c, 'M5 -12L8 -8L8 -12M10 -11L13 -8L13 -10Z', '#dd8544')
  mark(c, 'M9 -2C19 -6 21 4 12 3Q6 4 9 -2Z', '#ffeacd', edge)
  mark(c, 'M14 2Q15 0 14 -1M16 2V0', null, '#d99f73', .7)
  c.restore()
  c.save()
  c.translate(-9 - stretch * 2.5, -6 + Math.sin(t) * .65 + reach * 1.25)
  c.rotate(-slope * mirror * .7 + .13 * Math.cos(t * .65) - .16 * reach)
  floralEmblem(c, 'kitten', dark, time ? time + phase * 2 : 0)
  c.restore()
  mark(c, 'M-5 0Q-3 -3 1 0Q3 5 -1 5Q-6 6 -5 0Z', '#fff3df', edge)
  mark(c, 'M-3 4V2M-1 4V2', null, '#e2b381')
  // A reaching paw and the pendulum move in sequence, not in unison.
  c.save()
  c.translate(-18 - stretch, 0)
  c.rotate(-slope * mirror - .28 * reach)
  c.scale(1, 1 + reach * .44)
  mark(c, 'M-2 0Q-4 9 0 9Q5 9 3 0', '#ffe9cc', edge)
  c.translate(0, 6)
  c.scale(.78, .78)
  paw(c, edge)
  c.restore()
}

export function paintWhimsy(ctx: Pen, art: Style, b: ConnectionBrush) {
  const { length, focal, dark, phase, room, time, seed, place } = b
  if (length < 43) {
    place(focal, c => floralEmblem(c, art, dark, time), { scale: Math.min(.78, length / 40) })
    return
  }
  weave(ctx, b, art)
  const clock = time * 1.6 + phase * tau
  // A vertical thread can lean either way while a node moves. Turning by
  // the double angle keeps the animal upright through that transition.
  const angle = b.at(focal).angle
  const tilt = .46 * Math.sin(2 * angle)
  const scale = Math.min(1, length / 78) * (.62 + .38 * room)
  const compact = Math.min(1, .54 + length / 680)
  if (art === 'kitten') {
    place(focal, c => kitten(c, b, tilt), { angle: tilt, scale: scale * compact })
    if (length > 170) {
      const step = focal < length / 2 ? 1 : -1
      const d = focal + step * (length * .19 + 18)
      place(d, c => paw(c, '#bd7656'), { rotate: true, offset: 3, angle: step * 1.28, scale: .83 * scale })
      place(d + step * 14, c => paw(c, '#bd7656'), { rotate: true, offset: -2, angle: step * 1.82, scale: .65 * scale })
    }
    return
  }
  const red = art === 'crimson'
  if (length > 78) {
    for (const side of [-1, 1]) {
      const space = side > 0 ? length - focal : focal
      const d = focal + side * Math.min(200, space * (.34 + seed(side + 4) * .33))
      place(d, c => bead(c, red), { scale: scale * (side > 0 ? 1.08 : .87) })
      if (space > 80) place(d + side * 7, c => bead(c, red), { scale: scale * .62 })
      if (space > 165) place(d - side * 16, glint, { scale: scale * (.36 + .31 * Math.sin(clock + side)) })
    }
  }
  if (red) place(focal, c => knot(c, dark, clock), { scale: scale * compact * 1.08, offset: -2.4 * scale * Math.cos(angle) })
  else {
    const beat = .095 * Math.max(0, Math.cos(clock * 1.25)) ** 8
    place(focal, c => heart(c, dark, clock), { scale: scale * (.89 + .27 * compact + beat), angle: tilt * .73 })
  }
}
