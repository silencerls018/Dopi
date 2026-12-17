import type { ConnectionFlow, ConnectionStyle } from './connectionHighlightPreference'
import { isDecoratedStyle } from './connectionThemes'
import { strokeBend } from './connectionComposition'

export type FlowCurve = { startX: number; startY: number; endX: number; endY: number; bend: number }
export type FlowEdge = { id: string; curve: FlowCurve; active: boolean; incident: boolean; dot?: boolean }
export type FlowView = { zoom: number; x: number; y: number; width: number; height: number }
type Point = { x: number; y: number; distance: number }

// Stable per link, even after culling, reordering or selecting nodes. A final
// avalanche keeps adjacent ids (e.g. edge-1, edge-2) from travelling together.
export function phaseFor(id: string) {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

// Flatten once in canvas coordinates. Sampling by arc length makes the head
// move uniformly even around the near-vertical ends of a steep Bézier.
export function buildFlowTrack({ id, curve, active, incident, dot }: FlowEdge, art?: ConnectionStyle) {
  const { startX, startY, endX, endY, bend } = curve
  const points: Point[] = [{ x: startX, y: startY, distance: 0 }]
  const dx = endX - startX, dy = endY - startY
  const span = Math.hypot(dx, dy)
  const phase = phaseFor(id)
  const bendStroke = art && isDecoratedStyle(art) && art !== 'circuit' && art !== 'reactor' && art !== 'plasmaFilm'
    ? strokeBend(art, phase, span) : undefined
  const steps = Math.min(128, Math.max(32, Math.ceil(Math.sqrt(span) * 2)))
  // Use a consistent downward direction for gravity on reversed links.
  const side = dx / Math.hypot(dx, 42)
  const nx = -dy / (span || 1) * side, ny = dx / (span || 1) * side
  let length = 0
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, ease = t * t * (3 - 2 * t)
    const shift = bendStroke?.(t) ?? 0
    const x = startX + dx * ease + 3 * bend * t * (1 - t) * (1 - 2 * t) + nx * shift
    const y = startY + dy * ease + ny * shift
    const previous = points[points.length - 1]
    const delta = Math.hypot(x - previous.x, y - previous.y)
    if (delta === 0) continue
    length += delta
    points.push({ x, y, distance: length })
  }
  // Whole number of waves keeps the overlap at the ends seamless.
  const spacing = length / Math.max(1, Math.round(length / 325))
  // A falling petal or an orbit can still be visible after its anchor has
  // crossed the viewport boundary.
  const pad = art && isDecoratedStyle(art) ? 52 : 0
  return {
    id, points, length, spacing, active, incident, dot, phase,
    period: Math.max(1.25, spacing / 105),
    left: Math.min(startX, startX + bend, endX - bend, endX) - pad,
    right: Math.max(startX, startX + bend, endX - bend, endX) + pad,
    top: Math.min(startY, endY) - pad, bottom: Math.max(startY, endY) + pad,
  }
}

export type FlowTrack = ReturnType<typeof buildFlowTrack>

// Edits to text, progress and selection change the node map, but rarely move
// endpoints. Only keep the last visible set so old projects cannot accumulate.
export function createFlowTrackSelector(art?: ConnectionStyle) {
  let previous = new Map<string, { curve: FlowCurve; track: FlowTrack }>()
  return (edges: readonly FlowEdge[]) => {
    const cache = new Map<string, { curve: FlowCurve; track: FlowTrack }>()
    const tracks = edges.map(edge => {
      const known = previous.get(edge.id)
      const { startX, startY, endX, endY, bend } = edge.curve
      let track: FlowTrack
      if (known && known.curve.startX === startX && known.curve.startY === startY &&
          known.curve.endX === endX && known.curve.endY === endY && known.curve.bend === bend) {
        track = known.track
        if (track.active !== edge.active || track.incident !== edge.incident || track.dot !== edge.dot) {
          track = { ...track, active: edge.active, incident: edge.incident, dot: edge.dot }
        }
      } else track = buildFlowTrack(edge, art)
      cache.set(edge.id, { curve: edge.curve, track })
      return track
    })
    previous = cache
    return tracks
  }
}

export function flowHead(track: FlowTrack, elapsed: number) {
  return ((track.phase + elapsed / track.period) % 1) * track.spacing
}

export function pointAlongFlow(track: Pick<FlowTrack, 'points' | 'length'>, distance: number) {
  const { points, length } = track
  if (distance <= 0) return { ...points[0], index: 0 }
  if (distance >= length) return { ...points[points.length - 1], index: points.length - 1 }
  let lo = 0, hi = points.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].distance <= distance) lo = mid
    else hi = mid
  }
  const a = points[lo], b = points[hi]
  const fraction = (distance - a.distance) / (b.distance - a.distance)
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction, index: lo }
}

export function onscreenTracks(tracks: FlowTrack[], view: FlowView) {
  const { zoom, x, y, width, height } = view
  // Arc distance is at least the straight-line distance to the viewport.
  // Jump straight to the first possible wave, even on a million-unit link.
  const distance = (point: Point) => {
    const px = point.x * zoom + x, py = point.y * zoom + y
    return Math.hypot(Math.max(0, -16 - px, px - width - 16), Math.max(0, -16 - py, py - height - 16)) / zoom
  }
  const visible: { track: FlowTrack; start: number; end: number }[] = []
  for (const track of tracks) {
    if (!Number.isFinite(track.length) || track.length * zoom <= 3 || track.left * zoom + x > width + 16 ||
        track.right * zoom + x < -16 || track.bottom * zoom + y < -16 || track.top * zoom + y > height + 16) continue
    const start = distance(track.points[0])
    const end = track.length - distance(track.points[track.points.length - 1])
    if (end >= start) visible.push({ track, start, end })
  }
  return visible
}

// A cached radial sprite gives a small hot centre and feathered penumbra
// without a per-edge blur pass. The cool rim keeps white visible on paper.
export function flowLight(tint: string, white: boolean) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const ctx = sprite.getContext('2d')
  if (ctx) {
    const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    glow.addColorStop(0, '#ffffff')
    glow.addColorStop(0.12, white ? '#ffffff' : tint)
    glow.addColorStop(0.21, tint)
    glow.addColorStop(0.43, `color-mix(in srgb, ${tint} 30%, transparent)`)
    glow.addColorStop(1, `color-mix(in srgb, ${tint} 0%, transparent)`)
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, 64, 64)
  }
  return {
    sprite, core: white ? '#ffffff' : `color-mix(in srgb, ${tint} 76%, white)`,
    mid: `color-mix(in srgb, ${tint} 45%, transparent)`, transparent: `color-mix(in srgb, ${tint} 0%, transparent)`,
  }
}

type Light = ReturnType<typeof flowLight>

function trace(ctx: CanvasRenderingContext2D, track: FlowTrack, head: number, tail: number,
  size: number, intensity: number, light: Light, simplified: boolean) {
  const from = pointAlongFlow(track, head - tail)
  const to = pointAlongFlow(track, head)
  const fade = Math.min(1, head / (tail * 0.17), (track.length + tail - head) / tail)
  if (fade <= 0) return
  const alpha = intensity * fade
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  for (let i = from.index + 1; i <= to.index; i++) {
    const point = track.points[i]
    ctx.lineTo(point.x, point.y)
  }
  ctx.lineTo(to.x, to.y)
  const streak = ctx.createLinearGradient(from.x, from.y, to.x, to.y)
  streak.addColorStop(0, light.transparent)
  streak.addColorStop(0.46, light.mid)
  streak.addColorStop(0.88, light.core)
  streak.addColorStop(1, light.core)
  ctx.strokeStyle = streak
  if (!simplified) {
    ctx.lineWidth = size * 8
    ctx.globalAlpha = alpha * 0.10
    ctx.stroke()
  }
  ctx.lineWidth = size * 4.3
  ctx.globalAlpha = alpha * 0.27
  ctx.stroke()
  ctx.lineWidth = size * 1.85
  ctx.globalAlpha = alpha
  ctx.stroke()
  // Once the tip reaches the target it dissolves there while the tail drains.
  const radius = size * 11 * Math.min(1, fade * 1.5)
  ctx.drawImage(light.sprite, to.x - radius, to.y - radius, radius * 2, radius * 2)
}

export function paintConnectionFlow(ctx: CanvasRenderingContext2D, tracks: ReturnType<typeof onscreenTracks>, view: FlowView,
  elapsed: number, style: ConnectionFlow['style'], light: Light) {
  const { zoom, x, y, width, height } = view
  const dense = tracks.length > 70
  const focused = tracks.some(({ track }) => track.active || track.incident)
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const { track, start, end } of tracks) {
    const strong = track.incident || track.active
    const intensity = strong ? 1 : focused ? 0.31 : dense ? 0.72 : 0.94
    const size = (strong ? 1.18 : dense ? 0.82 : 1) / zoom
    const pulse = style === 'pulse'
    const tail = Math.min(track.spacing * (pulse ? 0.23 : 0.56), (pulse ? 24 : 104) * size)
    const echo = pulse ? tail * 1.46 : 0
    const first = flowHead(track, elapsed)
    const offset = first + Math.ceil((start - first) / track.spacing) * track.spacing
    const count = Math.ceil((end + tail + echo - offset) / track.spacing)
    for (let i = 0; i < count; i++) {
      const head = offset + track.spacing * i
      // Long offscreen sections on the infinite canvas don't need painting.
      const tip = pointAlongFlow(track, head)
      const padding = (tail + echo) * zoom + 16
      if (tip.x * zoom + x < -padding || tip.x * zoom + x > width + padding ||
          tip.y * zoom + y < -padding || tip.y * zoom + y > height + padding) continue
      if (head < track.length + tail) trace(ctx, track, head, tail, size * (pulse ? 1.18 : 1), intensity, light, dense)
      if (pulse && head > echo) trace(ctx, track, head - echo, tail * 0.6, size * 0.66, intensity * 0.74, light, true)
    }
  }
  ctx.globalAlpha = 1
}
