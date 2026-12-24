import type { ArtFlow } from './connectionHighlightPreference'
import type { flowLight } from './connectionFlow'
import { flowFrame, pointAlongFlow, type FlowPath } from './connectionFlowPath'

type Pen = CanvasRenderingContext2D
type Light = ReturnType<typeof flowLight>
type Detail = { start: number; end: number; size: number; intensity: number; simple: boolean }
type Brush = { ctx: Pen; path: FlowPath; light: Light; at: number; unit: number; alpha: number; time: number; simple: boolean }
const tau = Math.PI * 2

// Each style has a different gait, but all take their time from the canvas
// clock. Distances are in world space, accents and fringes in screen pixels.
const velocity: Record<ArtFlow, number> = {
  veil: 76, fireflies: 62, ripple: 69, chime: 89, prism: 87, koi: 56,
}

function glow(ctx: Pen, light: Light, x: number, y: number, radius: number, alpha: number) {
  ctx.globalAlpha = alpha
  ctx.drawImage(light.sprite, x - radius, y - radius, radius * 2, radius * 2)
}

function glint(ctx: Pen, x: number, y: number, width: number, height: number) {
  ctx.fillStyle = '#fff'
  ctx.beginPath()
  ctx.moveTo(x - width, y)
  ctx.quadraticCurveTo(x, y, x, y - height)
  ctx.quadraticCurveTo(x, y, x + width, y)
  ctx.quadraticCurveTo(x, y, x, y + height)
  ctx.quadraticCurveTo(x, y, x - width, y)
  ctx.fill()
}

// Two translucent folds share both ends. Their moving crossings become
// brighter where the fabric overlaps, with a hairline filament on each hem.
function veil({ ctx, path, light, at, time, unit, alpha, simple }: Brush) {
  const span = Math.min(158 * unit, path.length * .87)
  const count = simple ? 10 : 28
  const top: number[] = [], bottom: number[] = [], strand: number[] = []
  for (let i = 0; i <= count; i++) {
    const t = i / count
    const distance = at + span * (t - .5)
    if (distance < 0 || distance > path.length) continue
    const p = flowFrame(path, distance, 3 * unit)
    const spread = Math.sin(t * Math.PI) * unit * Math.min(1, distance / (14 * unit), (path.length - distance) / (14 * unit))
    const a = t * tau - time * 1.65
    const drift = 2.2 * Math.cos(a * .5)
    const high = (drift + 9 * Math.sin(a)) * spread
    const low = (drift - 6.7 * Math.sin(a + .92)) * spread
    top.push(p.x - p.ty * high, p.y + p.tx * high)
    bottom.push(p.x - p.ty * low, p.y + p.tx * low)
    if (!simple) {
      const curl = (drift + 12.5 * Math.sin(a + .65)) * spread
      strand.push(p.x - p.ty * curl, p.y + p.tx * curl)
    }
  }
  if (top.length < 4) return
  const last = top.length - 2
  const fold = ctx.createLinearGradient(top[0], top[1], top[last], top[last + 1])
  fold.addColorStop(0, light.transparent)
  fold.addColorStop(.35, light.tint)
  fold.addColorStop(.64, light.core)
  fold.addColorStop(1, light.transparent)
  ctx.beginPath()
  for (let i = 0; i <= last; i += 2) ctx.lineTo(top[i], top[i + 1])
  for (let i = last; i >= 0; i -= 2) ctx.lineTo(bottom[i], bottom[i + 1])
  ctx.fillStyle = fold
  ctx.globalAlpha = alpha * .34
  ctx.fill()
  ctx.strokeStyle = fold
  ctx.globalAlpha = alpha * .97
  ctx.lineWidth = unit * 1.15
  ctx.stroke()
  if (simple) return
  ctx.beginPath()
  for (let i = 0; i <= last; i += 2) ctx.lineTo(strand[i], strand[i + 1])
  ctx.lineWidth = unit * .75
  ctx.globalAlpha = alpha * .84
  ctx.stroke()
  const i = 2 * Math.floor(top.length * .29)
  glow(ctx, light, top[i], top[i + 1], 7.5 * unit, alpha * .83)
}

// Fixed particle offsets avoid frame-to-frame noise. Each mote has its own
// pace; the swarm exhales away from the cord, then gathers at the next port.
function fireflies({ ctx, path, light, at, time, unit, alpha, simple }: Brush) {
  const span = Math.min(105 * unit, path.length * .79)
  const count = simple ? 5 : 17
  for (let i = 0; i < count; i++) {
    const seed = i * 2.39996
    const t = .06 + .88 * ((i * .618034) % 1) + .055 * Math.cos(time * 1.6 + seed)
    const d = at + (t - .5) * span
    if (d < 0 || d > path.length) continue
    const p = pointAlongFlow(path, d)
    const breathe = .5 + .5 * Math.cos(time * (1.7 + (i % 5) * .35) + seed * 3)
    const spread = Math.min(1, d / (18 * unit), (path.length - d) / (18 * unit)) * unit
    const x = p.x + Math.cos(seed + time * 1.6) * spread * 6
    const y = p.y + Math.sin(seed * 5 + time * 1.3) * spread * (3.5 + i % 6 * 2.25)
    const size = (.72 + breathe * 1.24) * unit
    const opacity = alpha * (.19 + breathe * .81)
    glow(ctx, light, x, y, size * (i % 3 === 0 ? 5.1 : 2.5), opacity)
    if (!simple && i % 4 === 0 && breathe > .55) {
      ctx.globalAlpha = opacity * ((breathe - .55) / .45)
      glint(ctx, x, y, size * 1.65, size * 2.25)
    }
  }
}

// A travelling envelope excites individual strings in sequence, instead of
// translating a rigid waveform. The luminous tips trace a second, finer line.
function chime({ ctx, path, light, at, time, unit, alpha, simple }: Brush) {
  const span = Math.min(path.length * .83, 118 * unit)
  const step = (simple ? 7 : 4.25) * unit
  const tips: number[] = []
  ctx.beginPath()
  const first = Math.max(0, Math.ceil((at - span / 2) / step))
  const last = Math.min(path.length, at + span / 2)
  const count = Math.ceil(last / step - first)
  for (let n = 0; n < count; n++) {
    const i = first + n
    const d = i * step
    const p = flowFrame(path, d, 2 * unit)
    const envelope = Math.cos(Math.PI * (d - at) / span)
    const amplitude = (.5 + .5 * Math.cos(i * .61 - time * 3.4)) ** 1.6
    const h = (2.3 + 11.5 * amplitude) * envelope * envelope * unit
    const dx = p.ty * h, dy = p.tx * h
    ctx.moveTo(p.x + dx, p.y - dy)
    ctx.lineTo(p.x - dx, p.y + dy)
    if (!simple && h > unit * 3) tips.push(p.x + dx, p.y - dy)
  }
  ctx.globalAlpha = alpha * .85
  ctx.strokeStyle = light.tint
  ctx.lineWidth = unit * (simple ? 2 : 1.65)
  ctx.stroke()
  ctx.lineWidth = unit * .78
  ctx.strokeStyle = light.core
  ctx.stroke()
  if (simple) return
  ctx.fillStyle = light.core
  for (let i = 0; i < tips.length; i += 2) ctx.fillRect(tips[i] - unit, tips[i + 1] - unit, 2 * unit, 2 * unit)
}

// Local coordinates for the smaller, rotating shapes. Positive X is always
// the direction of travel, including on a returning or nearly vertical wire.
function ripple({ ctx, light, time, alpha, simple }: Brush) {
  const count = simple ? 2 : 3
  for (let i = 0; i < count; i++) {
    const t = (time * .62 + i / count) % 1
    const r = 2 + 19 * t
    const x = 6 - t * 22
    ctx.beginPath()
    ctx.ellipse(x, 0, r * .81, r * .56, -.24, 0, tau)
    ctx.strokeStyle = light.tint
    ctx.globalAlpha = alpha * (1 - t * t) * .89
    ctx.lineWidth = 1.65 - t
    ctx.stroke()
    if (!simple) {
      ctx.beginPath()
      ctx.ellipse(x, 0, r * .81, r * .56, -.24, time * 2, time * 2 + 2.1)
      ctx.strokeStyle = light.core
      ctx.lineWidth = 1.28
      ctx.stroke()
    }
  }
  glow(ctx, light, 6, 0, 12, alpha)
  glint(ctx, 6, 0, 3, 3)
}

function prism({ ctx, light, alpha, time, simple }: Brush) {
  const turn = Math.cos(time * 2.55)
  const h = 6.7 + 1.7 * turn
  const facet = 4.8 * Math.sin(time * 2.55)
  glow(ctx, light, 0, 0, 18, alpha * .84)
  ctx.beginPath()
  ctx.moveTo(-13, 0)
  ctx.lineTo(0, -h)
  ctx.lineTo(13, 0)
  ctx.lineTo(0, h)
  ctx.closePath()
  ctx.fillStyle = light.tint
  ctx.globalAlpha = alpha * .62
  ctx.fill()
  ctx.strokeStyle = light.core
  ctx.globalAlpha = alpha
  ctx.lineWidth = .95
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(-13, 0)
  ctx.lineTo(0, -h)
  ctx.lineTo(facet, 0)
  ctx.lineTo(0, h)
  ctx.lineTo(13, 0)
  ctx.fillStyle = light.core
  ctx.globalAlpha = alpha * (.67 + turn * .28)
  ctx.fill()
  if (simple) return
  ctx.fillStyle = light.tint
  ctx.beginPath()
  for (const x of [-29, -20, 20]) {
    const b = x === -29 ? 1.7 : 2.85
    ctx.moveTo(x - b * 1.6, 0)
    ctx.lineTo(x, -b)
    ctx.lineTo(x + b * 1.6, 0)
    ctx.lineTo(x, b)
    ctx.closePath()
  }
  ctx.fill()
  ctx.globalAlpha = alpha * (.63 + .37 * turn)
  glint(ctx, facet, -h * .45, 8, 6)
}

// A translucent split caudal fin follows the spine with a delayed beat.
// Draw both pectoral fins behind the body; markings stay anchored to it.
function koi({ ctx, light, alpha, time, simple }: Brush) {
  const beat = Math.sin(time * 5.6)
  const hip = beat * 3.4, tail = Math.sin(time * 5.6 - .94) * 8.5
  ctx.translate(2, Math.sin(time * 2.8) * 2.4)
  ctx.rotate(beat * .105)
  ctx.fillStyle = light.tint
  ctx.strokeStyle = light.core
  ctx.lineWidth = .7
  ctx.beginPath()
  for (const side of [-1, 1]) {
    ctx.moveTo(-5, hip)
    ctx.bezierCurveTo(-13, hip * 1.45, -16, tail + 8 * side, -27, tail + 5 * side)
    ctx.bezierCurveTo(-19, tail + 4 * side, -16, hip, -9, hip * .85)
    ctx.moveTo(5, 2 * side)
    ctx.quadraticCurveTo(3, (10 + beat * side) * side, -6, 9 * side + hip)
    ctx.quadraticCurveTo(-1, 6 * side, -2, 2 * side)
  }
  ctx.globalAlpha = alpha * .54
  ctx.fill()
  if (!simple) ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(14, 0)
  ctx.bezierCurveTo(13, -7.2, 3, -6.9, -5, hip - 3.3)
  ctx.quadraticCurveTo(-10, hip, -16, tail * .48 + hip * .45)
  ctx.quadraticCurveTo(-10, hip, -5, hip + 3.3)
  ctx.bezierCurveTo(3, 6.9, 13, 7.2, 14, 0)
  ctx.fillStyle = light.core
  ctx.globalAlpha = alpha
  ctx.fill()
  ctx.strokeStyle = light.rim
  ctx.globalAlpha = alpha * .58
  ctx.lineWidth = .65
  ctx.stroke()
  if (simple) return
  ctx.fillStyle = light.rim
  ctx.beginPath()
  ctx.ellipse(6.5, -.9, 3.1, 2.7, -.52, 0, tau)
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(.6, 1.5, 2.4, 2, .37, 0, tau)
  ctx.fill()
  ctx.globalAlpha = alpha
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(10.3, 3.1 * side, 1, 0, tau)
    ctx.fill()
  }
  glow(ctx, light, 14, 0, 5.4, alpha * .68)
}

const painters = { veil, fireflies, ripple, chime, prism, koi }

export function paintArtFlow(ctx: Pen, path: FlowPath, style: ArtFlow, light: Light, elapsed: number,
  { start, end, size, intensity, simple }: Detail) {
  if (path.length <= 3 * size || end <= start) return
  const spacing = path.length / Math.max(1, Math.round(path.length / Math.max(325, 155 * size)))
  const period = Math.max(style === 'koi' ? 2.3 : 1.75, spacing / velocity[style])
  const first = (path.phase + elapsed / period) % 1 * spacing
  const broad = style === 'veil' || style === 'fireflies' || style === 'chime'
  const unit = size * Math.min(1, path.length / (size * (broad ? 68 : 82)))
  const reach = (broad ? 81 : 34) * unit
  const offset = first + Math.ceil((Math.max(0, start - reach) - first) / spacing) * spacing
  const until = Math.min(path.length, end + reach)
  const count = Math.ceil((until - offset) / spacing)
  for (let i = 0; i < count; i++) {
    const at = offset + i * spacing
    const fade = Math.min(1, at / reach, (path.length - at) / reach)
    if (fade <= 0) continue
    const alpha = intensity * Math.sin(fade * Math.PI * .5)
    const time = elapsed + path.phase * tau
    const brush = { ctx, path, light, at, unit, alpha, time, simple }
    if (broad) painters[style](brush)
    else {
      const p = flowFrame(path, at, 4 * unit)
      ctx.save()
      ctx.transform(p.tx * unit, p.ty * unit, -p.ty * unit, p.tx * unit, p.x, p.y)
      painters[style](brush)
      ctx.restore()
    }
  }
}
