import type { PetPoint, PetRect } from './petPaths'
import { clamp, light, roundedRoute, twinkle } from './petScriptPaint'
import type { ScriptCard as ScriptLanding } from './petScriptDelivery'

export type { ScriptLanding }

export const RELEASE_MS = 470
export const ARRIVAL_MS = 1490
type Ink = CanvasRenderingContext2D

export const colors = {
  character: ['#fce0ed', '#b26181', '#ef92ad'],
  scene: ['#cff4ed', '#367975', '#72ccc1'],
  prop: ['#ffebbf', '#9e6836', '#ffcf7c'],
  unknown: ['#e3dfff', '#70629f', '#cbb6fa'],
} as const

// Already released cards stay in screen space if she is picked up mid-flight.
// Their destination can still change, e.g. the toolbar reflows as a pane opens.
export function flightPoint(start: PetPoint, end: PetPoint, t: number, width: number, height: number) {
  const dx = end.x - start.x, dy = end.y - start.y
  // Leave room for a tilted stack and its count badge as it approaches a
  // toolbar against the top edge. Only its centre needs to fit at touchdown.
  const size = clamp(t / .22) * (1 - clamp((t - .65) / .35) ** 1.6)
  const padX = Math.min(width / 2, 61) * size, padY = Math.min(height / 2, 51) * size
  const headroom = Math.max(0, start.y * .35 + end.y * .65 - 48)
  const arc = Math.min(clamp(Math.abs(dx) * .36, 78, 280), height * .42, headroom)
  const across = dx >= 0 ? 1 : -1
  const x = start.x + dx * t + across * Math.sin(Math.PI * t) * Math.min(105, Math.abs(dx) * .14 + 33)
  const y = start.y + dy * t - 4 * arc * t * (1 - t)
  return { x: clamp(x, padX, width - padX), y: clamp(y, padY, height - padY) }
}

// At full size, include the corners of a tilted stack and its count badge.
function clearance(p: PetPoint, panel: PetRect) {
  return Math.max((panel.left - p.x) / 65, (p.x - panel.right) / 65, (panel.top - p.y) / 54, (p.y - panel.bottom) / 54)
}

export function cardRoute(start: PetPoint, end: PetPoint, width: number, height: number, panel?: PetRect) {
  const direct = (t: number) => flightPoint(start, end, t, width, height)
  if (!panel) return direct
  let crosses = false
  for (let i = 1; i < 20 && !crosses; i++) crosses = clearance(direct(i / 20), panel) < 1
  if (!crosses) return direct

  const { left, right, top, bottom } = panel
  const side = start.x > (left + right) / 2 ? 1 : -1
  const lane = (sign: number) => sign > 0
    ? right + Math.min(139, (width - right) / 2)
    : left - Math.min(139, left / 2)
  const outer = lane(side)
  const above = top - Math.min(114, top / 2)
  const steps = [start]
  if (start.y > bottom && start.x > left && start.x < right) {
    steps.push({ x: outer, y: bottom + Math.min(105, (height - bottom) / 2) })
  } else if (start.y > top && Math.abs(start.x - outer) > 25) {
    steps.push({ x: outer, y: start.y - Math.min(94, (start.y - top) / 2) })
  }
  if (start.y > above) steps.push({ x: outer, y: above })
  if (end.y > top - 54 && (end.x < left || end.x > right)) {
    steps.push({ x: lane(end.x > right ? 1 : -1), y: above })
  }
  return roundedRoute([...steps, end])
}

function illustration(c: Ink, category: ScriptLanding['category']) {
  const [, edge, face] = colors[category]
  c.save()
  c.translate(-22, -24)
  c.lineWidth = 1.45
  c.lineCap = 'round'
  c.lineJoin = 'round'
  function ink(d: string, fill?: string) {
    const line = new Path2D(d)
    if (fill) { c.fillStyle = fill; c.fill(line, 'evenodd') }
    c.strokeStyle = edge
    c.stroke(line)
  }
  if (category === 'character') {
    ink('M15 8L19 4Q22 12 25 4L29 8 40 14 35 23 30 20 31 34H13L14 20 9 23 4 14Z', face)
    ink('M15 8L22 15 29 8 30 16 22 15 14 16Z', '#fff7ec')
    ink('M22 15V34M25 21H29V25L27 26 25 25Z')
  } else if (category === 'scene') {
    ink('M6 15H38V34H6Z', '#fff1dd')
    ink('M3 15L9 4H35L41 15Z', '#ed998b')
    ink('M9 19H14V25H9ZM30 19H35V25H30ZM17 20H27V34H17Z', face)
    ink('M5 34H39M16 6H28V13H16ZM16 6L22 10 28 6', '#fffef9')
  } else if (category === 'prop') {
    c.translate(-4, 4)
    c.rotate(-.23)
    ink('M20 21L39 10 43 17 39 19 37 16 34 18 36 22 32 24 30 20 22 25Z', face)
    ink('M23 24A10 10 0 1 1 3 24 10 10 0 1 1 23 24M17 24A4 4 0 1 0 9 24 4 4 0 1 0 17 24', '#ffdb78')
  } else {
    ink('M6 9H38V31H6Z', face)
    ink('M6 10L22 23 38 10M7 31L17 20M37 31L27 20', '#fff8fd')
  }
  c.restore()
}

export function paintScriptCard(c: Ink, item: ScriptLanding, start: PetPoint, end: PetPoint, age: number, width: number, height: number,
  panel?: PetRect) {
  if (age < 270) return
  const t = clamp((age - RELEASE_MS) / (ARRIVAL_MS - RELEASE_MS))
  const at = cardRoute(start, end, width, height, panel)
  const [tint, edge, glow] = colors[item.category]
  const pos = at(t)
  c.save()
  for (let i = 1; i <= 7; i++) {
    const lag = t - i * .023
    if (lag <= 0) break
    const tail = at(lag)
    c.globalAlpha = (1 - i / 8) * clamp((1 - t) * 5)
    twinkle(c, tail, 4 - i * .45, glow, i * 1.15)
  }
  if (t < 1) {
    const shape = clamp((age - 270) / 200)
    const size = (.2 + shape * .19 + .61 * clamp(t / .22)) * (1 - .9 * clamp((t - .65) / .35) ** 1.6)
    // The panel may leave less than one card width on compact displays.
    const narrow = Math.min(clamp(width / 610, .76, 1), panel ? clamp(clearance(pos, panel)) : 1)
    c.translate(pos.x, pos.y)
    c.rotate((start.x > end.x ? 1 : -1) * (.23 - .6 * t + .11 * Math.sin(2 * Math.PI * t)))
    c.scale(size * narrow, size * narrow)
    c.globalAlpha = shape * clamp((1 - t) * 5)
    c.lineWidth = 1.2
    c.strokeStyle = edge
    const paper = c.createLinearGradient(0, -32, 0, 32)
    paper.addColorStop(0, '#fffdfc')
    paper.addColorStop(1, tint)
    c.shadowColor = '#26163f38'
    c.shadowBlur = 6
    c.shadowOffsetY = 3
    for (let i = Math.min(2, Math.max(0, item.count - 1)); i >= 0; i--) {
      c.beginPath()
      c.roundRect(-46 + i * 3, -32 - i * 3, 92, 64, 10)
      c.fillStyle = paper
      c.fill()
      c.shadowColor = 'transparent'
      c.stroke()
    }
    illustration(c, item.category)
    c.font = '600 12px "Microsoft YaHei UI", "PingFang SC", sans-serif'
    c.fillStyle = '#363345'
    c.textAlign = 'center'
    const letters = Array.from(item.name.trim())
    const label = letters.length > 6 ? letters.slice(0, 5).join('') + '…' : item.name
    c.fillText(label, 0, 25, 79)
    if (item.count > 1) {
      c.fillStyle = edge
      c.beginPath()
      c.roundRect(22, -36, 31, 19, 9)
      c.fill()
      c.fillStyle = '#fffdfc'
      c.fillText('×' + item.count, 37, -22, 25)
    }
  } else {
    const tick = clamp((age - ARRIVAL_MS) / 340)
    c.globalAlpha = 1 - tick
    light(c, end, 22, glow)
    for (let i = 0; i < 8; i++) {
      const angle = Math.PI * i / 4 + .33
      const p = { x: end.x + Math.cos(angle) * (57 + 32 * tick), y: end.y + Math.sin(angle) * (20 + 21 * tick) }
      twinkle(c, p, 5.6, glow, angle + tick)
    }
  }
  c.restore()
}
