import { phaseFor, pointAlongFlow, type FlowTrack, type onscreenTracks } from './connectionFlow'
import { filament } from './cinematicPlasma'
import type { ConnectionStyle } from './connectionHighlightPreference'
import { isDecoratedStyle, paintDecoratedTrack, themeColors, type DecoratedStyle } from './connectionBrush'

type Pen = CanvasRenderingContext2D
type Paint = string | CanvasGradient
type Artwork = Exclude<ConnectionStyle, 'classic'>
type Visible = ReturnType<typeof onscreenTracks>
type StrokeTrack = Pick<FlowTrack, 'points' | 'length' | 'phase'>
type Stops = readonly [string, string, string, string, string]
const dark: Record<Exclude<Artwork, DecoratedStyle>, Stops> = {
  ribbon: ['#56c8bb', '#85cce6', '#a497f7', '#dcaaf6', '#f1b4dc'],
  aurora: ['#5b9eff', '#50c9eb', '#71f5c5', '#6ce0f3', '#aaa4ff'],
  weave: ['#ffb99d', '#ffcaad', '#f6cdef', '#aba6ff', '#8cc5ff'],
  stars: ['#8a92fd', '#b9adff', '#ffe9b4', '#ffcd93', '#f9a2c1'],
  ink: ['#a4c5d2', '#e1e7df', '#c0cad2', '#8497aa', '#ece3da'],
}
const light: typeof dark = {
  ribbon: ['#219f97', '#518dcf', '#7565df', '#b36ad6', '#d55b9e'],
  aurora: ['#3a69ca', '#1788a9', '#00a87e', '#2793bc', '#7363cc'],
  weave: ['#ca5837', '#db7441', '#af54a5', '#7352d9', '#346fcf'],
  stars: ['#5554b1', '#815abf', '#ac6a20', '#ce7645', '#bb477b'],
  ink: ['#20364b', '#283237', '#3b434a', '#60707b', '#323d42'],
}

// Resolve a chosen link/outline accent once per theme change. In the default
// palette the threads retain their individual dyes, even with the light off.
export function connectionPalette(art: Artwork, isDark: boolean, accent?: string) {
  const base = isDecoratedStyle(art) ? themeColors(art, isDark) : (isDark ? dark : light)[art]
  if (isDecoratedStyle(art)) accent = undefined
  const blend = (index: number, weight: number) => accent
    ? `color-mix(in srgb, ${accent} ${weight}%, ${base[index]})` : base[index]
  const stops: Stops = [blend(0, 64), blend(1, 80), accent || base[2], blend(3, 80), blend(4, 64)]
  return {
    art, stops, isDark,
    shine: isDark ? '#fffaff' : '#fff',
    glint: accent || (isDark ? '#ffebc2' : '#ad601a'),
    seal: accent || (isDark ? '#f68e76' : '#bb4b37'),
  }
}
type Palette = ReturnType<typeof connectionPalette>

// Reuse the flow's distance samples. Normals stay valid across selection,
// panning and zoom. All offsets are in screen pixels and vanish at the ports.
const profiles = new WeakMap<FlowTrack['points'], ReturnType<typeof profile>>()
function profile({ points, length }: StrokeTrack) {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)]
    const scale = 1 / (Math.hypot(b.x - a.x, b.y - a.y) || 1)
    const t = p.distance / length
    return { x: p.x, y: p.y, nx: (a.y - b.y) * scale, ny: (b.x - a.x) * scale, t,
      envelope: Math.min(1, t * 7, (1 - t) * 7), wave: Math.sin(Math.PI * t) }
  })
}
function samplesFor(track: StrokeTrack) {
  const cached = profiles.get(track.points)
  if (cached) return cached
  const samples = profile(track)
  profiles.set(track.points, samples)
  return samples
}
type Sample = ReturnType<typeof profile>[number]
type Offset = (p: Sample) => number

function parallel(ctx: Pen, points: Sample[], offset: Offset, backwards = false) {
  for (let i = 0; i < points.length; i++) {
    const p = points[backwards ? points.length - i - 1 : i]
    const shift = offset(p)
    ctx.lineTo(p.x + p.nx * shift, p.y + p.ny * shift)
  }
}

function star(ctx: Pen, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x, y - r)
  ctx.quadraticCurveTo(x + r * .1, y - r * .12, x + r * .84, y)
  ctx.quadraticCurveTo(x + r * .1, y + r * .12, x, y + r)
  ctx.quadraticCurveTo(x - r * .1, y + r * .12, x - r * .84, y)
  ctx.quadraticCurveTo(x - r * .1, y - r * .12, x, y - r)
  ctx.fill()
}

function drawArtwork(ctx: Pen, track: StrokeTrack, palette: Palette, size: number, opacity: number, elapsed: number, simple: boolean) {
  const { points, length, phase } = track
  const first = points[0], last = points[points.length - 1]
  const { art, stops, shine } = palette
  const gradient = ctx.createLinearGradient(first.x, first.y, last.x, last.y)
  gradient.addColorStop(0, stops[0])
  gradient.addColorStop(.26, stops[1])
  gradient.addColorStop(.56, stops[2])
  gradient.addColorStop(.82, stops[3])
  gradient.addColorStop(1, stops[4])
  const paint = first.x === last.x && first.y === last.y ? stops[2] : gradient
  const samples = simple || length < 16 * size ? [] : samplesFor(track)
  const line = (width: number, alpha: number, color: Paint = paint, offset?: Offset) => {
    ctx.globalAlpha = opacity * alpha
    ctx.lineWidth = width * size
    ctx.strokeStyle = color
    ctx.beginPath()
    if (offset) parallel(ctx, samples, offset)
    else for (const p of points) ctx.lineTo(p.x, p.y)
    ctx.stroke()
  }
  if (!samples.length) {
    line(2, .94)
    return
  }
  const strip = (a: Offset, b: Offset, alpha: number) => {
    ctx.beginPath()
    parallel(ctx, samples, a)
    parallel(ctx, samples, b, true)
    ctx.closePath()
    ctx.globalAlpha = opacity * alpha
    ctx.fillStyle = paint
    ctx.fill()
  }
  const angle = phase * Math.PI * 2
  const extent = Math.min(1, length / (68 * size))
  const unit = size * extent
  if (art === 'ribbon') {
    // A twisted fabric edge alternates between its coloured face and its
    // bright selvedge. Keep the Bézier spine inside the fabric at every phase.
    const folds = Math.min(10, 2.05 + length / 410)
    const twist = (p: Sample) => Math.cos(folds * Math.PI * p.t + angle - elapsed * 1.16)
    const width = (p: Sample) => unit * (.74 + p.envelope * (.45 + 3.18 * Math.abs(twist(p))))
    const drift = (p: Sample) => .46 * p.wave * Math.sin(p.t * Math.PI * 2 + angle - elapsed * .88)
    const upper = (p: Sample) => width(p) * (drift(p) - 1)
    const lower = (p: Sample) => width(p) * (drift(p) + 1)
    line(10, .075)
    strip(upper, lower, .94)
    line(.92, .9, paint, lower)
    line(.86, .77, shine, upper)
    line(1.06, .8, shine, p => width(p) * (drift(p) + .9 * p.envelope * twist(p)))
  } else if (art === 'aurora') {
    // Layer gauzy folds to get a soft edge without a blur filter per link.
    const arc = (p: Sample) => p.wave * unit * Math.sin(p.t * 5.6 + angle - elapsed * .66)
    line(12, .08)
    strip(p => arc(p) * 7.4, p => -arc(p) * 3.9, .23)
    strip(p => arc(p) * 4.6, p => -arc(p) * 1.7, .38)
    line(2.3, .94)
    line(.95, .88, shine, p => 1.35 * arc(p))
    line(1.15, .74, paint, p => 7.5 * arc(p))
  } else if (art === 'weave') {
    const turns = Math.min(16, Math.max(3, Math.round(length / 79)))
    const chord = (p: Sample) => Math.sin(Math.PI * turns * p.t) * unit * 3.9 * p.envelope
    line(1, .33)
    line(1.85, .96, stops[0], chord)
    line(1.85, .96, stops[4], p => -chord(p))
    ctx.fillStyle = shine
    ctx.globalAlpha = opacity * .9
    for (let i = 1; i < turns; i++) {
      const p = pointAlongFlow(track, length * i / turns)
      star(ctx, p.x, p.y, unit * 2.75)
    }
  } else if (art === 'stars') {
    line(4.8, .12)
    line(1.45, .95)
    const count = Math.min(20, Math.max(1, Math.round(length / 92)))
    for (let i = 0; i < count; i++) {
      const p = pointAlongFlow(track, length * (i + .48) / count)
      const r = unit * (i % 2 ? 4.2 : 6.1)
      ctx.globalAlpha = opacity
      ctx.fillStyle = i % 2 ? stops[1] : palette.glint
      star(ctx, p.x, p.y, r)
      ctx.fillStyle = shine
      star(ctx, p.x, p.y, r * .5)
      const spark = pointAlongFlow(track, length * (i + .72) / count)
      ctx.fillStyle = stops[3]
      star(ctx, spark.x, spark.y + (i % 2 ? 3 : -3) * unit, 2.2 * unit)
    }
  } else {
    const pressure = (p: Sample) => p.envelope * unit * (1 - p.t) * (1 + .26 * Math.sin(11 * p.t))
    line(1.05, .95)
    strip(p => -3.8 * pressure(p), p => 2.6 * pressure(p), .96)
    line(.85, .58, paint, p => -4.9 * pressure(p) - unit * p.wave)
    line(.65, .62, paint, p => 4.4 * pressure(p))
    line(.68, .45, shine, p => 2.05 * pressure(p))
    const mark = pointAlongFlow(track, length * .84)
    ctx.fillStyle = palette.seal
    ctx.globalAlpha = opacity
    ctx.fillRect(mark.x - 2.15 * unit, mark.y - 2.15 * unit, unit * 4.3, unit * 4.3)
  }
}

// A movable connection has its own sampled path but uses the same brushes.
export function paintConnectionStrand(ctx: Pen, strand: { x: number; y: number }[], art: Exclude<ConnectionStyle, 'ribbon'>,
  dark: boolean, time: number, opacity: number, progress: number, sourceId: string) {
  if (art === 'classic') {
    ctx.strokeStyle = dark ? '#b7c2d6' : '#637089'
    ctx.globalAlpha = opacity
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (const p of strand) ctx.lineTo(p.x, p.y)
    ctx.stroke()
    return
  }
  let length = 0
  const points = strand.map((p, i) => {
    if (i) length += Math.hypot(p.x - strand[i - 1].x, p.y - strand[i - 1].y)
    return { ...p, distance: length }
  })
  if (length < 1) return
  const track = { points, length, phase: phaseFor(sourceId) }
  if (isDecoratedStyle(art)) paintDecoratedTrack(ctx, art, track, 1, opacity, dark, time, progress)
  else drawArtwork(ctx, track, connectionPalette(art, dark), 1, opacity, time, false)
}

export function paintConnectionArt(ctx: Pen, visible: Visible, zoom: number, palette: Palette, elapsed: number,
  progress?: (id: string) => number) {
  const dense = visible.length > 70
  const highlights = visible.reduce((n, { track }) => n + Number(track.active || track.incident), 0)
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const { track } of visible) {
    const emphasized = track.active || track.incident
    const alpha = emphasized ? 1 : highlights ? .26 : dense ? .48 : .82
    const size = (track.active ? 1.32 : track.incident ? 1.12 : 1) / zoom
    const detail = track.active || (track.incident && highlights <= 32) || (!dense && zoom >= .45)
    if (palette.art === 'plasmaFilm' && (!detail || (visible.length > 12 && !track.active && !(track.incident && highlights <= 8)))) {
      // Reuse cached normals at overview scale. Keep a moving filament but
      // avoid hundreds of layered glows and branches on crowded canvases.
      const field = filament(track.phase, elapsed)
      const extent = size * Math.min(1, track.length / size / 145)
      ctx.beginPath()
      parallel(ctx, samplesFor(track), p => extent * field(p.t))
      ctx.globalAlpha = alpha * .47
      ctx.strokeStyle = palette.isDark ? '#305aff' : '#3644ca'
      ctx.lineWidth = 4 * size
      ctx.stroke()
      ctx.globalAlpha = alpha
      ctx.strokeStyle = palette.isDark ? '#b6ecff' : '#2560d6'
      ctx.lineWidth = 1.35 * size
      ctx.stroke()
    } else if (detail && isDecoratedStyle(palette.art)) {
      paintDecoratedTrack(ctx, palette.art, track, size, alpha, palette.isDark, elapsed, progress?.(track.id))
    } else drawArtwork(ctx, track, palette, size, alpha, elapsed, !detail)
    if (track.dot && palette.art !== 'plasmaFilm') {
      const end = track.points[track.points.length - 1]
      ctx.globalAlpha = alpha
      ctx.fillStyle = palette.stops[4]
      ctx.beginPath()
      ctx.arc(end.x, end.y, 2.9 * size, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
}
