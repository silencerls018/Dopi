import type { ConnectionAnchorSide } from '../../store/canvasStoreTypes'
import { paintConnectionStrand } from '../connectionArt'
import { isArtFlow, type ConnectionStyle, type FlowColor, type FlowStyle } from '../connectionHighlightPreference'
import { flowLight, phaseFor } from '../connectionFlow'
import { measureStrand } from '../connectionFlowPath'
import { paintArtFlow } from '../connectionMotion'
import { isDecoratedStyle, themeColors } from '../connectionThemes'
import { petLanding, type PetPoint, type PetRect } from './petPaths'
import { distance } from './petStage'
import { petRoute } from './petVisitPath'
import { actions, type Outfit, type WorkAction } from './petWardrobe'

type Anchor = [pinX: number, pinY: number, handX: number, handY: number]
type Ink = CanvasRenderingContext2D
export type ScriptOrigin = PetPoint & { exit?: number; route?: (t: number) => PetPoint }
export type ScriptTug = { t: number; dx?: number; dy: number; released?: number }
export type ScriptLink = {
  pin: PetPoint
  hand: PetPoint
  side: number
  size: number
  tint: string
}

// Original 308px cells in the same order as workCell. The jacket, hood,
// beret and headphones each put the hairpin and the props in different places.
const marks: Record<Outfit, Anchor[]> = {
  lilac: [
    [198,46,173,178],[199,47,167,180],[197,47,154,187],[199,47,159,187],
    [194,63,126,220],[193,63,126,220],[193,44,188,201],[186,39,173,209],
    [192,70,162,262],[194,53,167,199],[197,39,120,165],[200,68,160,202],
    [223,46,183,185],[226,43,183,185],[198,49,165,180],[194,44,207,197],
  ],
  mint: [
    [203,62,170,178],[192,57,196,165],[193,63,147,186],[192,60,174,184],
    [194,70,172,226],[200,86,165,231],[191,61,151,199],[187,53,163,194],
    [198,69,126,194],[189,58,158,193],[190,46,234,151],[192,67,155,186],
    [211,57,226,182],[212,57,206,207],[190,56,159,184],[189,49,109,156],
  ],
  berry: [
    [188,67,149,192],[188,67,162,185],[188,68,177,192],[188,68,154,190],
    [188,102,160,239],[188,104,160,237],[189,63,177,215],[189,65,198,222],
    [187,68,211,203],[186,68,196,183],[189,66,119,180],[189,68,162,185],
    [225,59,223,200],[228,61,223,200],[190,63,165,190],[179,56,140,169],
  ],
  denim: [
    [184,59,216,133],[184,48,116,158],[190,64,194,202],[187,44,169,144],
    [221,75,220,230],[219,89,211,236],[197,63,117,154],[183,44,164,204],
    [199,42,211,186],[199,61,164,212],[201,41,211,182],[181,61,166,192],
    [205,51,174,191],[201,51,203,204],[185,45,166,184],[173,41,103,163],
  ],
}

// Measured hairpin centres on each original sheet. Only poses used for
// delivering a card also need a precise hand position.
const plain: Record<string, Anchor | [number, number]> = {
  idle: [188,61,168,196], think: [197,41,165,166], walk: [229,47,234,188], land: [186,136,144,246],
  ask: [177,44,158,180], study: [191,69,157,188], examine: [207,69,175,191], proud: [196,56,164,191],
  carry: [185,51,169,161], flail: [179,58,148,165], pinch: [205,52,179,180], squish: [202,60,174,178],
  pucker: [211,47,178,173], surprise: [206,54,180,177],
  shoeStart: [207,62], shoeCry: [194,62], shoePlea: [202,62], shoeHuff: [195,62],
  blink: [186,61], wave: [185,60,92,160], wink: [181,61,149,164],
  cheer: [185,51], sleep: [166,93], flower: [181,81], tease: [181,49],
  reachOut: [198,54,156,164], brace: [193,61,155,183], caught: [197,61,154,184], wobble: [196,52,165,174],
  plop: [200,96,170,225], dazed: [205,85,162,218], cuddle: [189,52,165,186], beam: [193,51,165,187],
  pout: [196,54], giggle: [196,50],
  reach: [209,72], nose: [195,65], inhale: [211,63], sneeze: [181,94],
  berry: [195,53], bite: [192,55], chew: [202,57], heart: [202,61],
  can: [191,59], pour: [244,79], bouquet: [193,64], crown: [192,52],
  yawn: [191,54], hug: [188,53], bunnyNap: [181,88], stretch: [196,52],
  twirl: [192,49], spinRight: [209,46], spinBack: [180,49], spinLeft: [175,55],
  camera: [192,56], snap: [199,55], print: [191,64], photoShow: [191,50],
  imagine: [194,52], draw: [190,84,171,196], sketchShow: [188,61], clap: [198,49],
  hide: [193,59], peek: [190,57], nuzzle: [166,52], gift: [195,54],
  toyChest: [197,72], toyOpen: [199,72], toyDig: [172,83], toyClose: [195,99],
  toyCup: [204,60], toyWindup: [228,56], toyThrow: [243,55], toyWatch: [226,44],
  toyToe: [217,53], toyKick: [212,61], toyDive: [234,61], toyMiss: [240,97],
  toyPick: [197,94], toyHug: [194,48], toyLaugh: [189,80], toyInnocent: [187,33],
}

const tints = { lilac: '#dcaffb', mint: '#99e6d7', berry: '#ffb4c5', denim: '#a5c9ff' }
export function scriptAnchors(rect: PetRect, pose: string, outfit?: string, action?: string, left = false): ScriptLink {
  const suit = outfit && Object.hasOwn(marks, outfit) ? outfit as Outfit : undefined
  const index = actions.indexOf(action as WorkAction)
  const [px, py, hx = 168, hy = 196] = (suit && marks[suit][index]) || (Object.hasOwn(plain, pose) ? plain[pose] : plain.idle)
  const width = rect.right - rect.left, height = rect.bottom - rect.top
  const position = (x: number, y: number) => ({
    x: rect.left + width * (left ? 308 - x : x) / 308, y: rect.top + height * y / 308,
  })
  return { pin: position(px, py), hand: position(hx, hy), size: width / 308, side: left ? -1 : 1, tint: tints[suit || 'lilac'] }
}

export const clamp = (x: number, min = 0, max = 1) => Math.max(min, Math.min(max, x))
const ease = (x: number) => { const u = clamp(x); return u * u * (3 - 2 * u) }
const pulse = (x: number) => Math.exp(-x * x)

const mix = (a: PetPoint, b: PetPoint, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

// Round a detour by replacing each sharp corner with a tangent Bézier.
// Parameterising by travelled distance prevents a sudden pause at each bend.
export function roundedRoute(points: PetPoint[], maxRadius = 144) {
  const lengths = points.slice(1).map((p, i) => distance(points[i], p) || .01)
  const length = lengths.reduce((a, b) => a + b, 0)
  return (t: number) => {
    let remaining = t * length
    for (let i = 0; i < lengths.length; i++) {
      const a = points[i], b = points[i + 1], c = points[i + 2]
      const d = lengths[i], radius = c ? Math.min(d * .44, lengths[i + 1] * .44, maxRadius) : 0
      if (!c || remaining <= d - radius) return mix(a, b, remaining / d)
      if (remaining < d + radius) {
        const u = (remaining - d + radius) / (2 * radius)
        const enter = mix(b, a, radius / d), exit = mix(b, c, radius / lengths[i + 1])
        return mix(mix(enter, b, u), mix(b, exit, u), u)
      }
      remaining -= d
    }
    return points.at(-1)!
  }
}

const pad = (r: PetRect, amount: number): PetRect => ({
  left: r.left - amount, top: r.top - amount, right: r.right + amount, bottom: r.bottom + amount,
})

// Only the source and the hairpin affect the route. The dialogue floats
// above the wire, so opening, moving or expanding it leaves the curve alone.
function wireRoute(origin: ScriptOrigin, pin: PetPoint, card: PetRect, width: number, height: number) {
  const exit = origin.exit ?? 1
  if ((pin.x - origin.x) * exit > 132) return
  const bounds = { left: 5, top: 5, right: width - 5, bottom: height - 5 }
  const box = pad(card, 48)
  // Keep a visible exit lane even if the artist pans close to a screen edge.
  box.left = Math.max(bounds.left, box.left)
  box.right = Math.min(bounds.right, box.right)
  // Approach from above the hairpin. A line from a low port must not
  // double back across the character's eyes at the end of its route.
  const blocks = [box, { left: pin.x - 49, top: pin.y - 46, right: pin.x + 49, bottom: pin.y + 84 }]
  const start = petLanding(bounds, blocks, { x: exit > 0 ? box.right : box.left, y: origin.y })
  const end = petLanding(bounds, blocks, { x: pin.x, y: pin.y - 46 })
  if (!start || !end) return
  const turns = petRoute({ bounds, blocks }, start, end)
  if (!turns) return
  return roundedRoute([origin, start, ...turns, pin], 80)
}

// A document always unspools from its printed line. A regular node instead
// keeps the exact port the artist chose, even if Ranran changes sides.
export function scriptOrigin(card: PetRect, pin: PetPoint, width: number, height: number, icon: boolean,
  side?: ConnectionAnchorSide, actorCenter = pin.x, clipOutside = false): ScriptOrigin | undefined {
  const right = icon || !side ? card.left + card.right < 2 * actorCenter : side === 'right'
  const x = icon ? card.left + (card.right - card.left) * (right ? 66 : 26) / 104 : right ? card.right : card.left
  const y = card.top + (card.bottom - card.top) * (icon ? 56 / 126 : .5)
  if (x <= 0 || y <= 0 || x >= width || y >= height) {
    if (!clipOutside || !side) return
    // Keep the selected port's bearing, but bound the length of very long
    // strands. Let the canvas crop the end cap beyond the visible edge.
    const dx = x - pin.x, dy = y - pin.y
    const t = Math.min(1,
      dx > 0 ? (width + 24 - pin.x) / dx : dx < 0 ? (-24 - pin.x) / dx : Infinity,
      dy > 0 ? (height + 24 - pin.y) / dy : dy < 0 ? (-24 - pin.y) / dy : Infinity)
    return { x: pin.x + t * dx, y: pin.y + t * dy, exit: right ? 1 : -1 }
  }
  const origin: ScriptOrigin = { x, y, exit: right ? 1 : -1 }
  if (side && !icon) origin.route = wireRoute(origin, pin, card, width, height)
  return origin
}

// Approach the pin from above even when the document is below the actor.
// For a vertical connection, swing wide enough to go around her face.
function freeCurve(origin: ScriptOrigin, pin: PetPoint, t: number, ms: number): PetPoint {
  const dx = pin.x - origin.x, dy = pin.y - origin.y
  const swing = Math.sin(t * Math.PI)
  const wave = ms ? Math.sin(t * 10 - ms * .0033) * 5 + Math.sin(ms * .0026) * 5 : 0
  let x = origin.x + dx * (.055 * swing + t)
  const vertical = clamp(1 - Math.abs(dx) / 180)
  // When the page is directly above her, unfurl out of the printed line
  // first, then curl back under the title instead of crossing the lettering.
  const below = vertical * clamp(dy / 78)
  if (dy < 0) x += (dx > 0 ? -1 : 1) * Math.min(-dy + 10, 98) * vertical * swing
  else x += (origin.exit ?? 1) * Math.min(dy * .255, 54) * below * swing *
    (.55 + 1.55 * Math.cos(Math.PI * t + .11 * Math.sin(ms * .002)))
  const air = clamp((Math.min(origin.y, pin.y) - 8) / 54)
  const arch = 4 * t * t * (1 - t) * (59 + Math.min(95, Math.abs(dy) * .32))
  const base = origin.y + dy * (ease(t) + below * .53 * (t - ease(t)))
  const y = base + air * (swing * (wave + 12 * Math.sin(t * Math.PI * 2)) * (1 - .65 * below) - arch * (1 - below))
  return { x, y }
}

export function scriptCurve(origin: ScriptOrigin, pin: PetPoint, t: number, ms: number, tug?: ScriptTug): PetPoint {
  const point = origin.route ? origin.route(t) : freeCurve(origin, pin, t, ms)
  if (origin.route && ms) {
    const swing = Math.sin(t * Math.PI) * 4
    point.x += swing * Math.sin(t * 10 - ms * .0033)
    point.y += swing * Math.sin(t * 8 + ms * .0026)
  }
  if (tug) {
    const age = tug.released == null ? 0 : ms - tug.released
    const fraction = t < tug.t ? t / tug.t : (1 - t) / (1 - tug.t)
    const weight = ease(fraction) * Math.cos(age * .018) * Math.exp(-age * .0048)
    point.x += weight * (tug.dx ?? 0)
    point.y += weight * tug.dy
  }
  return point
}

// Project onto segments so the hit area stays continuous even on wide screens.
// Both ends belong to the script and actor, never to the elastic strand.
export function hitRibbon(strand: PetPoint[], p: PetPoint, radius: number) {
  let fraction: number | undefined
  let best = radius * radius
  for (let i = 6; i < strand.length - 7; i++) {
    const a = strand[i], b = strand[i + 1]
    const dx = b.x - a.x, dy = b.y - a.y
    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))
    const distance = (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
    if (distance < best) { fraction = (i + t) / (strand.length - 1); best = distance }
  }
  return fraction
}

export function light(c: Ink, p: PetPoint, size: number, tint: string, strength = 1) {
  if (strength <= .01 || size <= 0) return
  const glow = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, size)
  glow.addColorStop(0, '#fffaf7')
  glow.addColorStop(.35, tint + 'b0')
  glow.addColorStop(1, tint + '00')
  c.save()
  c.globalAlpha *= clamp(strength)
  c.fillStyle = glow
  c.fillRect(p.x - size, p.y - size, size * 2, size * 2)
  c.restore()
}

export function twinkle(c: Ink, p: PetPoint, size: number, color: string, angle: number) {
  if (size <= .15) return
  c.save()
  c.translate(p.x, p.y)
  c.rotate(angle)
  c.beginPath()
  c.moveTo(0, -size)
  for (let i = 0; i < 4; i++) {
    c.quadraticCurveTo(.06 * size, -.06 * size, size, 0)
    c.rotate(Math.PI / 2)
  }
  c.fillStyle = color
  c.fill()
  c.restore()
}

function bow(c: Ink, link: ScriptLink, ms: number, flash: number) {
  const { pin, size, tint, side } = link
  const scale = size * (1 + flash * .12)
  c.save()
  c.translate(pin.x, pin.y)
  c.scale(side * scale, scale)
  c.rotate(.09)
  const fill = c.createLinearGradient(0, -23, 0, 22)
  fill.addColorStop(0, '#fff4fc')
  fill.addColorStop(.43, tint)
  fill.addColorStop(1, '#8266ae')
  for (const wing of [-1, 1]) {
    c.save()
    c.scale(wing, 1)
    const flutter = Math.sin(ms * .004 + wing) * 4
    c.fillStyle = fill
    c.beginPath()
    c.moveTo(0, 3)
    if (wing > 0) {
      c.bezierCurveTo(17, 12, 13, 27, 27 + flutter, 42)
      c.lineTo(30 + flutter, 32)
      c.lineTo(37 + flutter, 36)
      c.bezierCurveTo(24, 29, 24, 6, 5, 0)
    } else {
      c.quadraticCurveTo(17, 12, 31 + flutter, 11)
      c.lineTo(26 + flutter, 6)
      c.lineTo(33 + flutter, 1)
      c.quadraticCurveTo(16, 5, 0, -1)
    }
    c.fill()
    c.beginPath()
    c.moveTo(0, -2)
    c.bezierCurveTo(13, -12, 30, -25 + flutter, 31, -12)
    c.bezierCurveTo(32, 7, 24, 11, 0, 4)
    c.closePath()
    c.fill()
    c.lineWidth = 1.7
    c.strokeStyle = '#fff2ff'
    c.stroke()
    c.beginPath()
    c.moveTo(1, 1)
    c.bezierCurveTo(24, -6, 27, -11, 26, -4)
    c.quadraticCurveTo(26, 2, 1, 1)
    c.fillStyle = '#79508b88'
    c.fill()
    c.restore()
  }
  c.restore()
  light(c, pin, size * (19 + flash * 30), tint, .42 + flash * .6)
  twinkle(c, pin, size * (9 + 14 * flash), '#fffdf3', .32 + flash * .32)
  if (flash > .04) {
    for (let j = 0; j < 4; j++) {
      const a = Math.PI * (1.05 + .29 * j)
      const p = { x: pin.x + (39 + 14 * flash) * size * Math.cos(a), y: pin.y + (34 + 13 * flash) * size * Math.sin(a) }
      twinkle(c, p, size * (6 + j % 2 * 4) * flash, j % 2 ? '#ffd791' : '#f9a6d9', .4)
    }
  }
}

function line(c: Ink, points: PetPoint[], color: string | CanvasGradient, width: number) {
  c.beginPath()
  for (const p of points) c.lineTo(p.x, p.y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}

function chargeHand(c: Ink, link: ScriptLink, t: number, tint: string, ms: number) {
  const { pin, side, hand, size } = link
  const route = (t: number) => {
    const u = 1 - t
    return {
      x: u*u*u*pin.x + 3*t*u*u*(pin.x + side*size*66) + 3*t*t*u*(pin.x + side*size*88) + t*t*t*hand.x,
      y: u*u*u*pin.y + 3*t*u*u*(pin.y + size*38) + 3*t*t*u*(hand.y + size*38) + t*t*t*hand.y,
    }
  }
  const trail = Array.from({ length: 9 }, (_, i) => route(clamp(t - i * .026)))
  const glow = ease(t * 6) * ease((1.16 - t) * 5)
  c.save()
  c.globalAlpha = .88 * glow
  line(c, trail, tint, 5.1 * size)
  line(c, trail, '#fff7ed', 1.75 * size)
  c.restore()
  light(c, trail[0], 28 * size, tint, glow)
  twinkle(c, trail[0], 12 * size * glow, '#fffdf4', .26)
  const charge = pulse((t - 1) / .22)
  light(c, hand, 54 * size, tint, charge)
  twinkle(c, hand, 20 * size * charge, '#fff9fd', .38)
  if (charge > .1) {
    for (let i = 0; i < 3; i++) {
      const a = ms * .003 + i * 2.1
      const p = { x: hand.x + Math.cos(a) * 32 * size, y: hand.y + Math.sin(a) * 30 * size }
      twinkle(c, p, 9 * size * charge, '#fff4dc', a)
    }
  }
}

function silk(c: Ink, strand: PetPoint[], origin: ScriptOrigin, pin: PetPoint, tint: string,
  curve: (t: number) => PetPoint, ms: number, retract: number) {
  const gradient = c.createLinearGradient(origin.x, origin.y, pin.x, pin.y)
  gradient.addColorStop(0, '#64cfc4')
  gradient.addColorStop(.35, '#90ccec')
  gradient.addColorStop(.66, '#b7a1f9')
  gradient.addColorStop(1, tint)
  const upper = [], lower = [], seam = []
  for (let i = 0; i <= 56; i++) {
    const t = retract + i / 56 * (1 - retract)
    const p = strand[i], q = curve(t + .001)
    const angle = Math.atan2(q.y - p.y, q.x - p.x)
    const twist = Math.cos(t * Math.PI * 2.4 - ms * .0019)
    const width = (.67 + 2.6 * Math.abs(twist) + .66 * t) * (.5 + .5 * ease(t * 6)) * (1 - retract)
    const x = -Math.sin(angle) * width, y = Math.cos(angle) * width
    upper.push({ x: p.x + x, y: p.y + y })
    lower.push({ x: p.x - x, y: p.y - y })
    seam.push({ x: p.x + x * twist, y: p.y + y * twist })
  }
  c.save()
  c.lineCap = 'round'
  c.globalAlpha = .88
  c.beginPath()
  for (const p of upper) c.lineTo(p.x, p.y)
  for (let i = lower.length - 1; i >= 0; i--) c.lineTo(lower[i].x, lower[i].y)
  c.closePath()
  c.fillStyle = gradient
  c.fill()
  c.globalAlpha = .09 * (1 - retract)
  line(c, strand, gradient, 13)
  c.globalAlpha = .88 * (1 - retract)
  line(c, lower, gradient, 1.05)
  line(c, upper, '#fffbff', .75)
  line(c, seam, '#fffaff', .95)
  c.restore()
}

type WirePaint = { art: ConnectionStyle; dark: boolean; progress: number; flow: FlowStyle; rate: number; color: FlowColor; sourceId: string }

// Cache one halo per active wire surface, including its light/dark variant.
const wireLights = new WeakMap<Ink, { key: string; light: ReturnType<typeof flowLight> }>()
function wireLight(c: Ink, tint: string, color: FlowColor, dark: boolean) {
  const white = color === 'white'
  const ink = white ? (dark ? '#bbdaff' : '#506f9c') : tint
  const key = color + ink
  let entry = wireLights.get(c)
  if (entry?.key !== key) {
    entry = { key, light: flowLight(ink, white) }
    wireLights.set(c, entry)
  }
  return entry.light
}

export function paintScriptRibbon(c: Ink, foreground: Ink, wire: WirePaint, link: ScriptLink, origin: ScriptOrigin,
  ms: number, tug?: ScriptTug, flight?: { age: number; tint: string }, retract = 0) {
  const { pin } = link
  const { art, dark, progress, flow, rate, color } = wire
  const decorated = isDecoratedStyle(art)
  const tint = decorated ? themeColors(art, dark)[2] : link.tint
  const time = flow === 'off' ? 0 : ms * rate
  // Keep pointer physics on the real clock, independent of the light speed.
  const waveTime = (flow === 'off' || art === 'plasmaFilm') && !tug ? 0 : ms
  const curve = (t: number) => scriptCurve(origin, pin, t, waveTime, tug)
  const strand = Array.from({ length: 57 }, (_, i) => curve(retract + i / 56 * (1 - retract)))
  if (art === 'ribbon') silk(c, strand, origin, pin, tint, curve, time, retract)
  else if (!decorated) paintConnectionStrand(c, strand, art, dark, time / 1000, 1 - retract, progress, wire.sourceId)
  c.globalAlpha = 1
  const tugAge = tug?.released == null ? Infinity : ms - tug.released
  let flash = 0
  if (ms && !retract && ((time && art !== 'plasmaFilm') || tug || flight)) {
    // During reading, follow a slow continuous pulse. A real receipt sends a
    // faster pulse in its own colour ahead of the card's release at 470 ms.
    const receipt = flight && flight.age < 620 ? flight : undefined
    const tone = receipt?.tint || (color === 'white' && decorated ? '#fffaff' : tint)
    const age = receipt?.age ?? time % 2950
    const toBow = receipt ? 175 : 2350
    const toHand = receipt ? 235 : 450
    // Card delivery and manual tugs retain their timed acknowledgement.
    const custom = isArtFlow(flow)
    if (custom && !receipt && time) {
      const path = measureStrand(strand, phaseFor(wire.sourceId))
      c.save()
      c.lineCap = c.lineJoin = 'round'
      paintArtFlow(c, path, flow, wireLight(c, tint, color, dark), time / 1000, {
        start: 0, end: path.length, size: 1, intensity: 1, simple: false,
      })
      c.restore()
    } else if ((time || receipt) && age <= toBow) {
      const u = age / toBow, progress = .55 * u + .45 * ease(u)
      const trail = Array.from({ length: flow === 'pulse' ? 4 : 12 }, (_, i) => curve(clamp(progress - i * .011)))
      line(c, trail, '#fff9ff', decorated ? 1.6 : 2.15)
      light(c, trail[0], decorated ? 11 : 15, tone)
      twinkle(c, trail[0], 5.5, '#fffdfa', ms * .002)
    }
    for (let j = 0; !custom && art === 'ribbon' && time && j < 9; j++) {
      const t = (j / 9 + time * .0001) % 1
      const dot = curve(t)
      dot.y += (j % 2 ? 8 : -8) * Math.sin(Math.PI * t)
      twinkle(c, dot, 1.5 + Math.sin(ms * .003 + j), j % 2 ? '#ccadff' : '#88dcce', .2)
    }
    if (tug) {
      const star = curve(tug.t + (1 - tug.t) * ease(tugAge === Infinity ? 0 : tugAge / 450))
      light(c, star, 12, '#ffbeda')
      twinkle(c, star, 6, '#fffeee', .24)
    }
    flash = Math.max(pulse((age - toBow) / 110), pulse((tugAge - 450) / 125))
    if (age >= toBow) chargeHand(foreground, link, (age - toBow) / toHand, receipt?.tint || link.tint, ms)
  }
  if (decorated) paintConnectionStrand(c, strand, art, dark, time / 1000, 1 - retract, progress, wire.sourceId)
  bow(foreground, link, time ? ms : 0, flash)
  return strand
}
