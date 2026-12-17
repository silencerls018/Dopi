import { pointAlongFlow, type FlowTrack } from './connectionFlow'
import { composition } from './connectionComposition'
import { paintFilmArc } from './cinematicPlasma'
import { paintFloral } from './connectionFloral'
import { floralEmblem } from './connectionFloralEmblems'
import { paintTech, techEmblem } from './connectionTech'
import { FLORAL_STYLES, themeColors, type DecoratedStyle, type FloralStyle } from './connectionThemes'
export { isDecoratedStyle, themeColors, type DecoratedStyle, type FloralStyle, type TechStyle } from './connectionThemes'

type Pen = CanvasRenderingContext2D
type Track = Pick<FlowTrack, 'points' | 'length' | 'phase'>
type Placement = { offset?: number; scale?: number; rotate?: boolean; angle?: number }
export type ConnectionBrush = {
  focal: number
  room: number
  seed: (index: number) => number
  length: number
  dark: boolean
  time: number
  phase: number
  progress: number
  at: (distance: number, offset?: number) => { x: number; y: number; angle: number }
  place: (distance: number, paint: (ctx: Pen) => void, options?: Placement) => void
}

function floral(art: DecoratedStyle): art is FloralStyle {
  return FLORAL_STYLES.some(style => style === art)
}
export function paintEmblem(ctx: Pen, art: DecoratedStyle, dark: boolean, time = 0) {
  if (art === 'plasmaFilm') return
  if (floral(art)) floralEmblem(ctx, art, dark, time)
  else techEmblem(ctx, art, dark, time)
}

// Both the moving ribbon and the regular Béziers use arc length in screen
// pixels, so motifs keep their proportions around bends and at any zoom.
export function paintDecoratedTrack(ctx: Pen, art: DecoratedStyle, track: Track, size: number,
  opacity: number, dark: boolean, time: number, progress = 1) {
  const { points, phase } = track
  const length = track.length / size
  if (points.length < 2 || !(length > 0)) return
  const at = (distance: number, offset = 0) => {
    const p = pointAlongFlow(track, distance * size)
    const i = Math.min(p.index, points.length - 2)
    const a = points[i], b = points[i + 1]
    // Interpolate neighbouring tangents so satellites and forked traces
    // turn smoothly as they travel from one flattened segment to the next.
    const before = points[Math.max(0, i - 1)], after = points[Math.min(points.length - 1, i + 2)]
    const t = Math.min(1, Math.max(0, (distance * size - a.distance) / (b.distance - a.distance || 1)))
    const dx = (1 - t) * (b.x - before.x) + t * (after.x - a.x)
    const dy = (1 - t) * (b.y - before.y) + t * (after.y - a.y)
    const angle = Math.atan2(dy, dx)
    return { x: p.x / size - offset * Math.sin(angle), y: p.y / size + offset * Math.cos(angle), angle }
  }
  const place: ConnectionBrush['place'] = (distance, paint, { offset, scale = 1, rotate, angle = 0 } = {}) => {
    if (distance < 0 || distance > length) return
    const u = Math.min(1, (progress * 1.12 - distance / length) / .12)
    if (u <= 0) return
    const p = at(distance, offset)
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(angle + (rotate ? p.angle : 0))
    const k = scale * (1 - .65 * (1 - u) ** 2)
    ctx.scale(k, k)
    ctx.globalAlpha *= u
    paint(ctx)
    ctx.restore()
  }
  ctx.save()
  ctx.scale(size, size)
  if (art === 'plasmaFilm') {
    paintFilmArc(ctx, { length, at, phase, dark, time }, opacity)
    ctx.restore()
    return
  }
  const first = points[0], last = points[points.length - 1]
  const stops = themeColors(art, dark)
  const chord = Math.hypot(last.x - first.x, last.y - first.y) / size
  const layout = composition(phase, length, chord)
  const accent = layout.focal / length
  const tint = ctx.createLinearGradient(first.x / size, first.y / size, last.x / size, last.y / size)
  tint.addColorStop(0, stops[0])
  tint.addColorStop(accent * .56, stops[1])
  tint.addColorStop(accent, stops[2])
  tint.addColorStop(.68 + .32 * accent, stops[3])
  tint.addColorStop(1, stops[4])
  ctx.strokeStyle = first.x === last.x && first.y === last.y ? stops[2] : tint
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  for (const p of points) ctx.lineTo(p.x / size, p.y / size)
  const fine = art === 'crimson' || art === 'heart' || art === 'kitten'
  ctx.globalAlpha = opacity * (dark ? .12 : .09)
  ctx.lineWidth = fine ? 3.4 : 4
  ctx.stroke()
  // The plasma discharge takes over from the guide as the forks appear.
  const plasma = art === 'plasma' && length >= 30 && length <= 960
  ctx.globalAlpha = opacity * (plasma ? 1 - progress * .76 : 1)
  ctx.lineWidth = fine ? 1.2 : 1.55
  ctx.stroke()
  ctx.globalAlpha = opacity
  if (progress > 0 && length >= 16) {
    const brush = { ...layout, at, place, dark, time, phase, length, progress }
    if (length > 72 && opacity > .35) place(layout.focal, pen => {
      const radius = 19 + layout.room * 12
      const halo = pen.createRadialGradient(0, 2, 3, 0, 2, radius)
      halo.addColorStop(0, stops[2] + (dark ? '4d' : '2b'))
      halo.addColorStop(.56, stops[1] + (dark ? '1c' : '10'))
      halo.addColorStop(1, stops[1] + '00')
      pen.fillStyle = halo
      pen.fillRect(-radius, 2 - radius, radius * 2, radius * 2)
    })
    if (floral(art)) paintFloral(ctx, art, brush)
    else paintTech(ctx, art, brush)
  }
  ctx.restore()
}
