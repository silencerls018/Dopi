import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { paintNodeThumbnail } from '../nodeThumbnail'
import { crumbs, ease, progress, scribble, spill, tape, type Doodle } from './petPrankArt'
import type { Damage, Prank } from './petPrankPlan'

type Brush = CanvasRenderingContext2D
type Point = [number, number]
type Shard = { path: Path2D; dx: number; dy: number; rotation: number }

export type Paper = {
  id: string
  kind: string
  title: string
  letters: string
  image?: HTMLCanvasElement
  blank: boolean
  damage: Damage
  ink?: Doodle
  pieces: Shard[]
  delay: number
  x: number; y: number; w: number; h: number
  dx: number; dy: number; turn: number
}

// Borrow a displayed frame once, never clone a node, start a decoder, fetch
// an asset, read pixels back or save a copy in the project.
export function preview(card: HTMLElement, node: GenerationCanvasNode, max: number) {
  if (!node.result || !['image', 'video'].includes(node.result.type)) return
  const source = card.querySelector<HTMLVideoElement>('video')
  const bitmap = card.querySelector<HTMLCanvasElement>('canvas[data-node-preview-bitmap], canvas[data-node-video-poster][data-poster-painted]')
  const poster = Array.from(card.querySelectorAll('img')).find(img => img.complete && img.naturalWidth &&
    [node.result?.url, node.result?.thumbnailUrl].includes(img.getAttribute('src') || img.currentSrc))
  const image = document.createElement('canvas')
  const ctx = image.getContext('2d')
  if (!ctx) return
  try {
    const live = source && source.readyState >= 2 ? source : bitmap ?? poster
    const w = live instanceof HTMLVideoElement ? live.videoWidth : live instanceof HTMLImageElement ? live.naturalWidth : live?.width
    const h = live instanceof HTMLVideoElement ? live.videoHeight : live instanceof HTMLImageElement ? live.naturalHeight : live?.height
    if (live && w && h && w > 2 && h > 2) {
      const scale = Math.min(1, max / Math.max(w, h))
      image.width = Math.max(1, Math.round(w * scale))
      image.height = Math.max(1, Math.round(h * scale))
      ctx.drawImage(live, 0, 0, image.width, image.height)
      return image
    }
    if (paintNodeThumbnail(image, node.id, node.result, undefined, card)) return image
  } catch { /* A recycled poster may disappear just before impact. */ }
}

function piece(points: Point[], dx: number, dy: number, rotation: number): Shard {
  const path = new Path2D()
  for (const [x, y] of points) path.lineTo(x, y)
  path.closePath()
  return { path, dx, dy, rotation }
}

export function splitPaper(damage: Damage, w: number, h: number): Shard[] {
  const a = w / 2, b = h / 2
  if (damage === 'tear') {
    const seam: Point[] = Array.from({ length: 18 }, (_, i) =>
      [Math.sin(i * .6) * a * .14 + (Math.random() - .5) * 14, i * h / 17 - b])
    return [piece([[-a, -b], ...seam, [-a, b]], -14, -12, -.14),
      piece([[a, -b], ...seam, [a, b]], 18, 17, .22)]
  }
  if (damage !== 'glass') return []
  // Neighbours share the same jagged seam, including the four corners.
  const edge = [[-a, -b], [-a * .42, -b], [a * .25, -b], [a, -b], [a, 0],
    [a, b], [a * .34, b], [-a * .31, b], [-a, b], [-a, b * .13]]
  const hit: Point = [(Math.random() - .5) * a * .54, (Math.random() - .5) * b * .5]
  const rays = edge.map(([x, y]): Point[] => [
    [(x + hit[0]) * .5 + (Math.random() - .5) * a * .25, (y + hit[1]) * .5 + (Math.random() - .5) * b * .22], [x, y],
  ])
  return rays.map(([bend, end], i) => {
    const [bend2, end2] = rays[(i + 1) % rays.length]
    const angle = Math.atan2(bend[1] + bend2[1] - 2 * hit[1], bend[0] + bend2[0] - 2 * hit[0])
    const d = Math.min(96, Math.min(a, b) * (.12 + Math.random() * .32 + (i % 3 ? 0 : .27)))
    return piece([hit, bend, end, end2, bend2], Math.cos(angle) * d, Math.sin(angle) * d,
      (Math.random() - .5) * (i % 3 ? .21 : .55))
  })
}

function outline(paper: Paper, t: number) {
  const { w, h, damage } = paper
  const a = w / 2, b = h / 2
  const shape = new Path2D()
  if (damage === 'bite' && t > 0) {
    const bites = 1 + Math.floor(progress(t) * 2), step = Math.min(w * .2, h * .22, 46)
    shape.moveTo(-a, -b)
    shape.lineTo(a - step * (bites + .5), -b)
    for (let i = bites; i > 0; i--) shape.quadraticCurveTo(a - i * step, -b + step * 1.4, a - (i - .5) * step, -b)
    shape.quadraticCurveTo(a - step, -b + step, a, -b + step)
    shape.quadraticCurveTo(a - step, -b + step * 1.5, a, -b + step * 2)
    shape.lineTo(a, b); shape.lineTo(-a, b); shape.closePath()
  } else shape.roundRect(-a, -b, w, h, Math.min(13, w / 8, h / 8))
  return shape
}

function face(c: Brush, paper: Paper) {
  const { w, h, image, letters, kind } = paper
  if (image) {
    const f = Math.min(w / image.width, h / image.height)
    const width = image.width * f, height = image.height * f
    c.drawImage(image, -width / 2, -height / 2, width, height)
  } else if (kind === 'video') {
    // A posterless video stays a film frame. Never force playback to sample it.
    c.fillStyle = '#cfc2fa'
    const side = Math.min(w, h) * .11
    c.beginPath()
    c.moveTo(-side * .7, -side); c.lineTo(side, 0); c.lineTo(-side * .7, side)
    c.fill()
    for (let i = -5; i <= 5; i++) {
      for (const edge of [1, -1]) c.fillRect(i * w / 12 - 4, edge * (h / 2 - 10) - 3, 8, 6)
    }
  } else if (kind === 'audio') {
    c.fillStyle = '#b6b0fa'
    for (let i = -20; i < 21; i++) {
      const height = (.07 + .42 * Math.abs(Math.sin(i * .47) * Math.cos(i * 1.7))) * h
      c.fillRect(i * w / 48, -height / 2, w / 75, height)
    }
  } else if (letters) {
    c.fillStyle = '#efedf6'
    c.font = '15px system-ui'
    const chars = Array.from(letters)
    const length = Math.max(1, Math.floor((w - 26) / 15))
    for (let i = 0; i * length < chars.length && i * 22 < h - 25; i++)
      c.fillText(chars.slice(i * length, i * length + length).join(''), -w / 2 + 13, 23 - h / 2 + i * 22, w - 26)
  }
}

export function paintCard(c: Brush, p: Paper, time: number, story: Prank) {
  const age = time - p.delay
  // The repair succeeds for one beat. The last bit of tape then gives way.
  const repair = story === 'repair'
  const recover = repair ? ease((time - 2010) / 1170) : 0
  const collapse = repair ? ease((time - 4750 - p.delay * .48) / 620) : 0
  const t = progress(age / 870), scale = 1 - recover * .95 + collapse * 1.08
  const kick = (1 - (1 - t) ** 3 * Math.cos(t * 7.2)) * scale
  const { damage, w, h } = p
  const bed = story === 'nap' && p.delay === 0
  const swing = damage === 'hang' ? Math.sin(t * 10) * .6 * (1 - t) : 0
  const x = p.x + p.dx * kick, y = p.y + p.dy * kick - Math.sin(t * Math.PI) * Math.min(32, h * .16)
  c.save()
  c.translate(x, y)
  c.rotate(p.turn * kick + swing)
  if (bed) c.scale(1 - ease(t) * (1 - 30 / w), 1 - ease(t) * (1 - 142 / h))
  if (damage === 'hide') c.scale(1 - .84 * ease(t), 1 - .84 * ease(t))
  if (damage === 'squash') c.scale(1 + kick * .1, 1 - kick * .67)
  if (damage === 'hang' && t > 0) {
    const y = -h / 2
    c.beginPath()
    c.moveTo(-w * .38, y); c.lineTo(0, y - 32); c.lineTo(w * .38, y)
    c.strokeStyle = '#f3e3c7'; c.lineWidth = 2; c.stroke()
    c.fillStyle = '#fa728a'; c.beginPath(); c.arc(0, y - 32, 6, 0, Math.PI * 2); c.fill()
  }
  const shapes = p.pieces.length && t > 0 ? p.pieces : [ { path: outline(p, t), dx: 0, dy: 0, rotation: 0 } ]
  for (const s of shapes) {
    c.save()
    c.translate(s.dx * kick, s.dy * kick + Math.sin(t * Math.PI) * s.dy * .53)
    c.rotate(s.rotation * kick)
    c.fillStyle = '#282632'; c.fill(s.path)
    c.save()
    c.clip(s.path)
    face(c, p)
    c.restore()
    c.strokeStyle = damage === 'bite' ? '#ffda8c' : '#fff4e6cb'
    c.lineWidth = damage === 'tear' ? 3 : 1.2; c.stroke(s.path)
    c.restore()
  }
  if (damage === 'melt') {
    for (let i = 0; i < 6; i++) {
      const length = ease((age - i * 57) / 1150) * (24 + 18 * Math.cos(i * 4))
      c.fillStyle = i % 2 ? '#ffa6bc' : '#d6bcff'
      c.beginPath(); c.roundRect(w * (i / 6 - .5), h / 2 - length, w / 6 + 1, length * 2 + 1, w / 13); c.fill()
    }
  }
  if (p.title && damage !== 'hang' && !bed && !p.pieces.length) {
    c.font = '600 13px system-ui'
    const width = Math.min(w, c.measureText(p.title).width + 18)
    c.fillStyle = '#252431'; c.beginPath(); c.roundRect(-w / 2, -h / 2 - 28, width, 24, 6); c.fill()
    c.fillStyle = '#fff9ef'; c.fillText(p.title, 9 - w / 2, -h / 2 - 11, width - 16)
  }
  const size = Math.min(2.15, w / 180, h / 122)
  c.scale(size, size)
  const reveal = progress((age - 190) / 950)
  const design = p.blank ? 'portrait' : p.ink
  if (design && !bed) scribble(c, design, reveal)
  if (t && (p.pieces.length || damage === 'bite')) crumbs(c, t, 15, damage === 'bite')
  if (repair) {
    const flip = p.turn > 0 ? 1 : -1
    tape(c, -15 * flip, -21, -.38 * flip, (time - 2540 - p.delay * .34) / 430)
    if (p.pieces.length) tape(c, 24 * flip, 20, .71 * flip + collapse * .9, (time - 2880 - p.delay * .33) / 420, '#c8aaff')
  }
  if (!bed) spill(c, p.kind, reveal, p.letters)
  c.restore()
}
