import { blockingActorColor, type BlockingFrame } from '../../../electron/shared/sceneBlocking'

export const boardWidth = 1000
export const boardHeight = 720
const left = 62
const top = 46
const spanX = boardWidth - 2 * left
const spanY = spanX * Math.sin(Math.PI / 4)
const clamp = (n: number) => Math.max(0, Math.min(100, n))

export function floorPoint(x: number, y: number) {
  return { x: left + spanX * x / 100, y: top + spanY * y / 100 }
}

export function boardPosition(x: number, y: number) {
  return { x: Math.round(clamp(100 * (x - left) / spanX)), y: Math.round(clamp(100 * (y - top) / spanY)) }
}

type Point = { x: number; y: number }
type Box = Point & { width: number; height: number }

const paper = '#fcfcfa'
const ink = '#283039'
const placeInk = '#70767b'
const labelFont = (actor: boolean) => (actor ? '600 25px' : '500 21px') + ' "Microsoft YaHei", Arial, sans-serif'

function floorGrid(c: CanvasRenderingContext2D) {
  c.fillStyle = paper
  c.fillRect(0, 0, boardWidth, boardHeight)
  for (let grid = 10; grid < 100; grid += 10) {
    const a = floorPoint(grid, 0), b = floorPoint(grid, 100), d = floorPoint(0, grid), e = floorPoint(100, grid)
    c.strokeStyle = grid % 20 === 0 ? '#d9dcdd' : '#e9ebea'
    c.lineWidth = 1
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.moveTo(d.x, d.y); c.lineTo(e.x, e.y); c.stroke()
  }
  c.lineWidth = 2
  c.strokeStyle = '#c2c6c7'
  c.strokeRect(left, top, spanX, spanY)
}

function drawAnchor(c: CanvasRenderingContext2D, label: string) {
  c.strokeStyle = placeInk
  c.fillStyle = paper
  c.lineWidth = 3
  c.beginPath()
  if (/门|入口|出口|\b(door|entrance|exit)\b/i.test(label)) {
    c.moveTo(-21, 9); c.lineTo(-13, 9); c.lineTo(-13, -15)
    c.moveTo(-13, -15); c.arc(-13, 9, 24, -Math.PI / 2, 0)
    c.moveTo(11, 9); c.lineTo(21, 9)
  } else if (/长椅|座椅|长凳|替补席|休息凳|\bbench\b/i.test(label)) {
    c.rect(-23, -8, 46, 12); c.fill()
    c.moveTo(-17, 4); c.lineTo(-17, 10); c.moveTo(17, 4); c.lineTo(17, 10)
  } else if (/围挡|围板|护栏|栏杆|\b(railing|barrier)\b/i.test(label)) {
    c.moveTo(-26, -4); c.lineTo(26, -4); c.moveTo(-26, 2); c.lineTo(26, 2)
    for (const x of [-21, 0, 21]) { c.moveTo(x, -8); c.lineTo(x, 7) }
  } else {
    c.rect(-8, -8, 16, 16); c.fill()
  }
  c.stroke()
}

function strokeRole(c: CanvasRenderingContext2D, tint: string, width: number) {
  c.strokeStyle = tint
  const hex = c.strokeStyle.match(/^#([a-f\d]{6})$/i)?.[1]
  if (hex) {
    const rgb = [0, 2, 4].map(index => Number.parseInt(hex.slice(index, index + 2), 16))
    // Keep pale yellow/green identities recognizable against white at thumbnail size.
    if (.21 * rgb[0] + .72 * rgb[1] + .07 * rgb[2] > 175) {
      c.strokeStyle = 'rgb(' + rgb.map(v => Math.round(v * .59)).join(',') + ')'
      c.lineWidth = width + 1.8; c.stroke()
    }
  }
  c.strokeStyle = tint; c.lineWidth = width; c.stroke()
}

function facingArrow(c: CanvasRenderingContext2D, facing: number, tint: string) {
  const rad = facing * Math.PI / 180
  const dx = Math.sin(rad), dy = -Math.cos(rad) * Math.SQRT1_2
  const angle = Math.atan2(dy, dx)
  const tip = { x: dx * 52, y: -6 + dy * 52 }
  c.beginPath()
  c.moveTo(dx * 25, -6 + dy * 25); c.lineTo(tip.x, tip.y)
  c.moveTo(tip.x - 12 * Math.cos(angle - .62), tip.y - 12 * Math.sin(angle - .62))
  c.lineTo(tip.x, tip.y); c.lineTo(tip.x - 12 * Math.cos(angle + .62), tip.y - 12 * Math.sin(angle + .62))
  strokeRole(c, tint, 5)
  return tip
}

function drawPerson(c: CanvasRenderingContext2D, tint: string) {
  // White interiors mask the floor grid. The same hue outlines head, body and direction.
  c.fillStyle = '#ffffff'
  c.beginPath()
  c.moveTo(-7, -14); c.quadraticCurveTo(-13, -14, -15, -7)
  c.lineTo(-18, 0); c.quadraticCurveTo(-19, 5, -15, 5)
  c.quadraticCurveTo(-13, 5, -11, 1); c.lineTo(-8, -4); c.lineTo(-8, 2)
  c.lineTo(-9, 10); c.quadraticCurveTo(-10, 15, -6, 15)
  c.quadraticCurveTo(-3, 15, -2, 10); c.lineTo(0, 5); c.lineTo(3, 12)
  c.quadraticCurveTo(4, 16, 8, 14); c.quadraticCurveTo(10, 13, 9, 9)
  c.lineTo(8, 2); c.lineTo(8, -4); c.lineTo(12, 2)
  c.quadraticCurveTo(14, 6, 17, 4); c.quadraticCurveTo(20, 3, 18, -1)
  c.lineTo(15, -8); c.quadraticCurveTo(13, -14, 7, -14)
  c.closePath(); c.fill(); strokeRole(c, tint, 4.4)
  c.beginPath(); c.ellipse(0, -20, 8.5, 9, 0, 0, Math.PI * 2); c.fill(); strokeRole(c, tint, 4.4)
}

function labelLines(c: CanvasRenderingContext2D, label: string, maxWidth: number) {
  // Wrap at word boundaries where available, including long Chinese labels with no spaces.
  const text = label.trim()
  if (!text) return []
  if (c.measureText(text).width <= maxWidth) return [text]
  const lines: string[] = []
  let line = ''
  for (const token of text.split(/(\s+|(?=[\u3000-\u9fff]))/u).filter(Boolean)) {
    if (line && c.measureText(line + token).width > maxWidth) { lines.push(line.trimEnd()); line = '' }
    for (const char of token) {
      if (!line && !char.trim()) continue
      if (line && c.measureText(line + char).width > maxWidth) { lines.push(line); line = '' }
      line += char
    }
  }
  if (line.trim()) lines.push(line.trim())
  if (lines.length > 3) {
    let last = lines[2]
    while (last.length && c.measureText(last + '…').width > maxWidth) last = last.slice(0, -1)
    return [...lines.slice(0, 2), last + '…']
  }
  return lines
}

function overlap(a: Box, b: Box) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
}

type Caption = Point & { text: string; actor: boolean }
function drawCaption(c: CanvasRenderingContext2D, item: Caption, occupied: Box[]) {
  c.font = labelFont(item.actor)
  const lines = labelLines(c, item.text, 280)
  if (!lines.length) return
  const width = Math.ceil(Math.max(...lines.map(s => c.measureText(s).width))) + 14
  const lineHeight = item.actor ? 29 : 25
  const height = lines.length * lineHeight + 4
  // Try below, either side and above, then a second ring for tight groups near the frame edge.
  const candidates: Box[] = []
  for (const gap of [item.actor ? 22 : 16, 55, 90]) {
    for (const [cx, cy] of [[-width / 2, gap], [gap + 6, -height / 2], [-gap - 6 - width, -height / 2], [-width / 2, -gap - height - 10]]) {
      candidates.push({ x: Math.max(5, Math.min(boardWidth - 5 - width, item.x + cx)),
        y: Math.max(5, Math.min(boardHeight - 5 - height, item.y + cy)), width, height })
    }
  }
  const score = (b: Box) => occupied.reduce((area, other) => area + overlap(b, other), 0)
  let box = candidates[0], penalty = score(box)
  for (const next of candidates.slice(1)) {
    if (!penalty) break
    const amount = score(next)
    if (amount < penalty) { box = next; penalty = amount }
  }
  occupied.push(box)
  const nearest = { x: Math.max(box.x, Math.min(box.x + width, item.x)), y: Math.max(box.y, Math.min(box.y + height, item.y)) }
  if (Math.hypot(nearest.x - item.x, nearest.y - item.y) > 50) {
    c.beginPath(); c.moveTo(item.x + (nearest.x - item.x) * .35, item.y + (nearest.y - item.y) * .35)
    c.lineTo(nearest.x, nearest.y); c.strokeStyle = '#a4aaad'; c.lineWidth = 1.5; c.stroke()
  }
  c.fillStyle = paper
  c.fillRect(box.x, box.y, width, height)
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = item.actor ? ink : '#51595e'
  lines.forEach((line, i) => c.fillText(line, box.x + width / 2, box.y + 2 + (i + .5) * lineHeight))
}

export function drawBlockingDiagram(canvas: HTMLCanvasElement, frame: BlockingFrame, colors: Record<string, string>, selected = '') {
  if (canvas.width !== boardWidth) canvas.width = boardWidth
  if (canvas.height !== boardHeight) canvas.height = boardHeight
  const c = canvas.getContext('2d')
  if (!c) throw new Error('当前环境无法绘制站位图。')
  c.save()
  floorGrid(c)
  c.lineJoin = 'round'; c.lineCap = 'round'
  const captions: Caption[] = [], occupied: Box[] = []
  const members = [...frame.anchors.map((a, i) => ({ ...a, id: 'anchor:' + i, text: a.label, actor: false, facing: 0 })),
    ...[...frame.actors].sort((a, b) => a.y - b.y).map(a => ({ ...a, text: a.name, actor: true }))]
  for (const member of members) {
    const { x, y } = floorPoint(member.x, member.y)
    c.save(); c.translate(x, y)
    if (selected === member.id) {
      c.beginPath(); c.ellipse(0, member.actor ? -7 : 0, 31, member.actor ? 28 : 20, 0, 0, Math.PI * 2)
      c.setLineDash([4, 5]); c.strokeStyle = '#596368'; c.lineWidth = 2; c.stroke(); c.setLineDash([])
    }
    if (member.actor) {
      const tint = colors[member.id] || blockingActorColor(member.id)
      const tip = facingArrow(c, member.facing, tint)
      occupied.push({ x: x + Math.min(-22, tip.x - 10), y: y + Math.min(-32, tip.y - 10),
        width: Math.max(22, tip.x + 10) - Math.min(-22, tip.x - 10), height: Math.max(18, tip.y + 10) - Math.min(-32, tip.y - 10) })
      drawPerson(c, tint)
    } else {
      drawAnchor(c, member.text)
      occupied.push({ x: x - 26, y: y - 15, width: 52, height: 28 })
    }
    c.restore()
    captions.push({ x, y, text: member.text, actor: member.actor })
  }
  for (const caption of captions.sort((a, b) => Number(b.actor) - Number(a.actor))) drawCaption(c, caption, occupied)
  c.restore()
}

export function makeBlockingPng(doc: Document, frame: BlockingFrame, colors: Record<string, string>) {
  const canvas = doc.createElement('canvas')
  drawBlockingDiagram(canvas, frame, colors)
  return canvas.toDataURL('image/png')
}
