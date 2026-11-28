export type WindPoint = { x: number; y: number; dx: number; dy: number; vx: number; vy: number; glow: number }
type WindWave = { x: number; y: number; radius: number }
export type StarWindField = {
  points: WindPoint[]; active: Set<WindPoint>; waves: WindWave[]
  spacing: number; columns: number; rows: number
}
type Position = { x: number; y: number }
const MAX_DISPLACEMENT = 14
const WAVE_RADIUS = 168
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

export function createStarWindField(width: number, height: number): StarWindField {
  const spacing = Math.max(22, Math.ceil(Math.sqrt(width * height / 6000)))
  const columns = Math.max(0, Math.ceil((width - 12) / spacing))
  const rows = Math.max(0, Math.ceil((height - 12) / spacing))
  const points: WindPoint[] = []
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    points.push({ x: 12 + column * spacing, y: 12 + row * spacing, dx: 0, dy: 0, vx: 0, vy: 0, glow: 0 })
  }
  return { points, active: new Set(), waves: [], spacing, columns, rows }
}

function visit(field: StarWindField, left: number, top: number, right: number, bottom: number, apply: (p: WindPoint) => void): void {
  const minColumn = Math.max(0, Math.floor((left - 12) / field.spacing))
  const maxColumn = Math.min(field.columns - 1, Math.ceil((right - 12) / field.spacing))
  const minRow = Math.max(0, Math.floor((top - 12) / field.spacing))
  const maxRow = Math.min(field.rows - 1, Math.ceil((bottom - 12) / field.spacing))
  for (let row = minRow; row <= maxRow; row++) for (let col = minColumn; col <= maxColumn; col++) apply(field.points[row * field.columns + col])
}

/** Sweep the complete pointer segment so fast movements cannot skip the stars between samples. */
export function blowStarWind(field: StarWindField, from: Position, to: Position, elapsedMs: number): void {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy)
  if (!length || elapsedMs > 150 || elapsedMs <= 0) return
  const speed = length / Math.max(elapsedMs, 8) * 1000
  const radius = 82 + Math.min(25, speed / 60)
  const impulse = Math.min(66, speed * .045)
  visit(field, Math.min(from.x, to.x) - radius, Math.min(from.y, to.y) - radius,
    Math.max(from.x, to.x) + radius, Math.max(from.y, to.y) + radius, (point) => {
      const along = clamp(((point.x - from.x) * dx + (point.y - from.y) * dy) / (length * length), 0, 1)
      const distance = Math.hypot(point.x - from.x - dx * along, point.y - from.y - dy * along)
      if (distance >= radius) return
      const force = impulse * (1 - distance / radius) ** 2
      point.vx = clamp(point.vx + dx / length * force, -220, 220)
      point.vy = clamp(point.vy + dy / length * force, -220, 220)
      field.active.add(point)
    })
}

export function rippleStarWind(field: StarWindField, position: Position): void {
  // Repeated clicks stay responsive without accumulating unbounded waves.
  field.waves.push({ ...position, radius: 0 })
  if (field.waves.length > 3) field.waves.shift()
}

export function stepStarWind(field: StarWindField, elapsedSeconds: number): boolean {
  const dt = clamp(elapsedSeconds, 0, .032)
  for (const wave of field.waves) {
    const previousRadius = wave.radius
    wave.radius = Math.min(WAVE_RADIUS, wave.radius + dt * 240)
    visit(field, wave.x - wave.radius, wave.y - wave.radius, wave.x + wave.radius, wave.y + wave.radius, point => {
      const dx = point.x - wave.x, dy = point.y - wave.y, distance = Math.hypot(dx, dy)
      if (distance > wave.radius || distance < previousRadius || (previousRadius > 0 && distance === previousRadius)) return
      const strength = 1 - distance / WAVE_RADIUS
      if (distance > 0) { point.vx += dx / distance * 72 * strength; point.vy += dy / distance * 72 * strength }
      point.glow = Math.max(point.glow, strength)
      field.active.add(point)
    })
  }
  field.waves = field.waves.filter(wave => wave.radius < WAVE_RADIUS)
  for (const point of field.active) {
    point.vx += (-110 * point.dx - 17 * point.vx) * dt
    point.vy += (-110 * point.dy - 17 * point.vy) * dt
    point.dx += point.vx * dt; point.dy += point.vy * dt
    point.glow = Math.max(0, point.glow - dt * 3)
    const distance = Math.hypot(point.dx, point.dy)
    if (distance > MAX_DISPLACEMENT) { point.dx *= MAX_DISPLACEMENT / distance; point.dy *= MAX_DISPLACEMENT / distance }
    if (Math.abs(point.dx) + Math.abs(point.dy) + Math.abs(point.vx) + Math.abs(point.vy) < .13 && !point.glow) {
      point.dx = point.dy = point.vx = point.vy = 0
      field.active.delete(point)
    }
  }
  return field.active.size > 0 || field.waves.length > 0
}

export function resetStarWind(field: StarWindField): void {
  for (const point of field.active) point.dx = point.dy = point.vx = point.vy = point.glow = 0
  field.active.clear(); field.waves = []
}
