import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { createShuffleBag } from './petShuffle'
import { distance, type Garden } from './petStage'
import type { NodeVisit } from './petVisits'
import { doodles, ease, paw, progress } from './petPrankArt'
import { paintCard, preview, splitPaper, type Paper } from './petPrankCard'
import { damagePlan, type Prank, type PrankLevel } from './petPrankPlan'

const limit = { small: 2, chain: 4, chaos: 24, late: 24 }
const clamp = (v: number, size: number, margin: number) =>
  Math.max(Math.min(margin, size / 2), Math.min(v, Math.max(size - margin, size / 2)))

function papers(field: Garden, scene: NodeVisit, level: PrankLevel, story: Prank, simple: boolean) {
  const { nodes } = useGenerationCanvasStore.getState()
  const byId = new Map(nodes.map(n => [n.id, n]))
  const { width, height } = field
  const ready = field.nodes.flatMap(({ left, right, top, bottom, element }) => {
    if (!element?.isConnected || !element.dataset.nodeId || element.matches('[data-status="error"], [data-status="recoverable"], [data-render-mode="lightweight"]')) return []
    const node = byId.get(element.dataset.nodeId)
    if (!node || !['text', 'image', 'video', 'audio'].includes(node.kind)) return []
    const w = right - left, h = bottom - top
    if (Math.min(w, h) < 36 || w > width * 1.2 || h > height * 1.2) return []
    const origin = { x: left + w / 2, y: top + h / 2 }
    const travel = element === scene.card ? 0 : distance(scene.anchor, origin)
    return [{ element, node, w, h, ...origin, travel }]
  }).sort((a, b) => a.travel - b.travel)
  const damageAt = damagePlan(level, story)
  const pickArt = createShuffleBag(doodles)
  const small = level === 'small'
  const direction = scene.edge === 'left' ? 1 : -1
  const result: Array<{ element: HTMLElement; paper: Paper }> = []
  const capacity = Math.min(limit[level], simple ? 6 : 24)
  for (const { element, node, w, h, x, y, travel } of ready.slice(0, capacity + 4)) {
    const i = result.length
    if (i >= capacity) break
    const kind = node.result?.type ?? node.kind
    const image = preview(element, node, simple ? 200 : 480)
    if (node.result && kind === 'image' && !image) continue
    const letters = kind === 'text' ? (node.result?.text || node.prompt || '').slice(0, 180) : ''
    const blank = !image && !letters && !node.result
    let damage = damageAt(i)
    if (damage === 'hide' && !field.home) damage = 'squash'
    const sign = (i % 2 ? -1 : 1) * direction
    let turn = small ? .09 : .24 + Math.random() * .43
    if (damage === 'glass' || damage === 'tear') turn = .09
    if (damage === 'flip') turn = 2.83 + Math.random() * .6
    if (damage === 'fall') turn = 1.28 + Math.random() * .52
    if (damage === 'hang') turn = .5 + Math.random() * .39
    const force = small ? .09 : .58 + Math.random() * .42
    const radius = Math.min(w / 2, 122) * force
    let dx = direction * radius, dy = (Math.random() - .45) * Math.min(h, 190) * force
    if (damage === 'stack' && i > 0) {
      const neighbour = result[i - 1].paper
      dx = neighbour.x + neighbour.dx - x + .33 * w
      dy = neighbour.y + neighbour.dy - y + .24 * h
      turn = .12
    }
    dx = clamp(x + dx, width, w * .43 + 14) - x
    dy = clamp(y + dy, height, h * .45 + 22) - y
    if (damage === 'hide' && field.home) {
      dx = field.home.x - x
      dy = field.home.y - y - 12
    }
    if (story === 'nap' && i === 0) {
      // Bring the makeshift bed to her feet instead of teleporting the actor.
      turn = Math.PI / 2
      dx = scene.anchor.x - x
      dy = scene.anchor.y - y + 5
    }
    const ink = damage === 'glass' || damage === 'tear' || damage === 'hide' || damage === 'squash' ? undefined :
      small || story === 'doodle' || i === 1 || i === 2 || i % 3 === 0 ? pickArt() : undefined
    result.push({ element, paper: { id: node.id, title: (node.title || '').slice(0, 54), kind, letters, blank, image,
      damage, pieces: splitPaper(damage, w, h), ink, w, h, x, y, dx, dy, turn: turn * sign,
      delay: Math.min(1180, travel * .87 + i * 50) } })
  }
  return result
}

function backdrop(cards: Paper[], host: HTMLElement, field: Garden, story: Prank, originals: Element[]) {
  const { edges, groups } = useGenerationCanvasStore.getState()
  const map = new Map(cards.map(p => [p.id, p]))
  const links: [Paper, Paper][] = []
  for (const e of edges) {
    const a = map.get(e.source), b = map.get(e.target)
    if (a && b) links.push([a, b])
    if (links.length === 26) break
  }
  if (links.length && links.length === edges.length) {
    originals.push(...host.querySelectorAll('.generation-canvas-v2__edges, .generation-canvas-v2__edge-raster'))
  }
  if (story === 'yarn' && !links.length) cards.slice(1).forEach((card, i) => links.push([cards[i], card]))
  const boxes = groups.flatMap(group => {
    const members = group.nodeIds.flatMap(id => map.get(id) ?? [])
    if (members.length < 2 || members.length !== group.nodeIds.length) return []
    const el = host.querySelector<HTMLElement>(`.generation-canvas-v2__group-box[data-group-id="${CSS.escape(group.id)}"]`)
    if (!el || el.dataset.collapsed === 'true') return []
    const r = el.getBoundingClientRect()
    return [{ el, name: group.name, x: (r.left + r.width / 2 - field.viewport.left) / field.scale, y: (r.top + r.height / 2 - field.viewport.top) / field.scale,
      w: r.width / field.scale, h: r.height / field.scale }]
  }).slice(0, 4)
  originals.push(...boxes.map(box => box.el))
  return (c: CanvasRenderingContext2D, elapsed: number) => {
    const f = ease(elapsed / 1270)
    for (const { x, y, w, h, name } of boxes) {
      c.save()
      c.translate(x, y + 22 * f); c.rotate(-.25 * f)
      c.strokeStyle = '#ecba85'; c.lineWidth = 3
      c.strokeRect(-w / 2, -h / 2, w, h)
      c.fillStyle = '#d89452aa'
      for (const side of [-1, 1]) {
        const left = side * w / 2
        c.beginPath(); c.moveTo(left, -h / 2); c.lineTo(left + 45 * f * side, -h * .35)
        c.lineTo(left + 45 * f * side, h * .55); c.lineTo(left, h / 2); c.fill()
      }
      c.fillRect(-w / 2, -h / 2 - 18 * f, w, 18 * f)
      c.fillStyle = '#ffe1a6'
      c.font = 'bold 14px system-ui'
      c.fillText(name, 14 - w / 2, 21 - h / 2, Math.max(1, w - 28))
      c.restore()
    }
    links.forEach(([a, b], i) => {
      const pull = (story === 'yarn' ? 220 : 86) * f * (i % 2 ? -1 : 1)
      const x = a.x + a.dx * f, y = a.y + a.dy * f, u = b.x + b.dx * f, v = b.y + b.dy * f
      c.beginPath(); c.moveTo(x, y)
      c.bezierCurveTo(x + pull + 68, y - pull, u - pull - 68, v + pull, u, v)
      c.strokeStyle = ['#b5a4ffd9', '#ff91c8d9', '#76e2dfd9'][i % 3]
      c.lineWidth = story === 'yarn' ? 4 : 2
      c.stroke()
      if (story === 'yarn') {
        c.beginPath()
        c.ellipse((x + u) / 2, (y + v) / 2, 30 * f, 54 * f, i + f, 0, Math.PI * 2)
        c.stroke()
      }
    })
  }
}

// Keep every original hit target at its real position. Only the paint is
// hidden while an inert sibling shows the illusion. No DOM clones, exports,
// canvas store writes, lingering animation loops or per-frame layout reads.
export function stagePrank(layer: HTMLElement, field: Garden, scene: NodeVisit, level: PrankLevel, story: Prank,
  interrupt: () => void) {
  const simple = layer.dataset.lightweight === 'true'
  const canvas = document.createElement('canvas')
  const { width, height } = field
  const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt((simple ? 1000000 : 3200000) / (width * height)))
  canvas.width = Math.ceil(width * ratio)
  canvas.height = Math.ceil(height * ratio)
  const brush = canvas.getContext('2d')
  if (!brush) return
  const cast = papers(field, scene, level, story, simple)
  if (!cast.length) return
  const cards = cast.map(item => item.paper)
  if (story === 'nap') cards.reverse()
  const host = layer.parentElement ?? layer
  const originals: Element[] = cast.map(item => item.element)
  const behind = backdrop(cards, host, field, story, originals)
  canvas.dataset.petPrank = story
  canvas.dataset.level = level
  canvas.dataset.damage = cards.map(p => p.damage).join(' ')
  canvas.dataset.media = cards.map(p => p.kind).join(' ')
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '-1' })
  brush.scale(ratio, ratio)
  brush.lineJoin = 'round'; brush.lineCap = 'round'
  const animations: Animation[] = []
  let frame = 0, last = -Infinity
  const releaseImages = () => {
    for (const p of cards) {
      if (p.image) p.image.width = p.image.height = 1
      p.image = undefined
    }
  }
  // A background task may start without a pointer or keyboard event.
  const tasks = new MutationObserver(records => {
    if (records.some(({ target }) => target instanceof Element &&
      target.matches('[data-status="running"], [data-status="queued"], [data-tidying="true"]'))) interrupt()
  })
  const stop = () => {
    tasks.disconnect()
    host.removeEventListener('playing', interrupt, true)
    canvas.removeEventListener('contextlost', interrupt)
    cancelAnimationFrame(frame)
    for (const a of animations) a.cancel()
    canvas.remove()
    canvas.width = canvas.height = 1
    releaseImages()
  }
  const start = performance.now()
  const duration = story === 'repair' ? 6100 : 2550
  const paint = (now: number) => {
    const time = now - start
    if (time - last < (simple ? 60 : 32) && time < duration) {
      frame = requestAnimationFrame(paint)
      return
    }
    last = time
    brush.clearRect(0, 0, width, height)
    behind(brush, time)
    for (const p of cards) paintCard(brush, p, time, story)
    if (story === 'doodle') for (let i = 0; i < 9; i++) {
      paw(brush, width * (.11 + i * .095), height * (.55 + Math.sin(i * 1.8) * .06),
        progress((time - i * 152) / 155), .9 + i * .21, i)
    }
    if (time < duration) frame = requestAnimationFrame(paint)
    else releaseImages()
  }
  try {
    paint(start)
    layer.prepend(canvas)
    tasks.observe(host, { subtree: true, attributeFilter: ['data-status', 'data-tidying'] })
    host.addEventListener('playing', interrupt, true)
    canvas.addEventListener('contextlost', interrupt)
    for (const element of originals) animations.push(element.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'both' }))
    return stop
  } catch (error) {
    stop()
    throw error
  }
}
