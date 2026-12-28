import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { filmOffset, filmTimes, paintStrike } from './cinematicPlasma'
import { phaseFor } from './connectionFlow'
import { moving, petPanels } from './pet/petStage'
import { nodeContact, petContact, type Contact, type Conductor, type WirePoint } from './plasmaInteraction'

type Mount = { stage: HTMLElement; host: HTMLElement; layer: HTMLElement }
type Intent = 'pet' | 'cat' | SVGPathElement
const restingKitten = '[data-kitten]:not([hidden]):is([data-scene="node"], [data-scene="wire"], [data-scene="sleep"]):not([data-pose="jump"])'
const hit = '.generation-canvas-v2__edge-hit'
const conductors = '.generation-canvas-v2-node[data-node-id], .canvas-node-sticker[data-sticker-id], .generation-canvas-v2__group-box-label'
const ready = '[data-static-ready="true"]'
const pause = moving + ', [data-dense-overview="true"], [data-sticker-mode="true"]'
const local = (box: DOMRect, scale: number, x: number, y: number) => ({ x: (x - box.left) / scale, y: (y - box.top) / scale })

// Hit paths already describe the live editor geometry, including anchors on
// non-image cards. Sample a bounded set on layout changes and on interaction,
// never in the discharge animation loop.
function measure({ stage, host, layer }: Mount, only?: SVGPathElement) {
  const box = host.getBoundingClientRect()
  const scale = box.width / host.clientWidth || 1
  const width = host.clientWidth, height = host.clientHeight
  const points: WirePoint[] = []
  const cards: Conductor[] = []
  const raster = layer.querySelector<HTMLCanvasElement>('canvas[data-connection-style="plasmaFilm"]')
  const paths = only ? [only] : layer.querySelectorAll<SVGPathElement>(hit)
  let inspected = 0
  for (const path of paths) {
    if (points.length >= 120 || inspected++ >= 120) break
    const bounds = path.getBoundingClientRect()
    if (bounds.right < box.left || bounds.left > box.right || bounds.top > box.bottom || bounds.bottom < box.top) continue
    const matrix = path.getScreenCTM()
    const ids = path.parentElement?.dataset
    if (!matrix || !ids?.edgeId) continue
    const length = path.getTotalLength()
    if (length <= 1) continue
    // Sample the same deflected filament as the raster, not the invisible
    // Bézier hit lane underneath it. This keeps a branch attached at zoom.
    const emphasis = ids.active ? 1.32 : ids.incident ? 1.12 : 1
    const screenLength = length * Math.hypot(matrix.a, matrix.b) / scale / emphasis
    const phase = phaseFor(ids.edgeId)
    for (const t of [.5, .32, .68, .17, .83, .07, .93]) {
      const d = length * t
      const p = path.getPointAtLength(d).matrixTransform(matrix)
      const tangent = path.getPointAtLength(Math.min(length, d + .5)).matrixTransform(matrix)
      const angle = Math.atan2(tangent.y - p.y, tangent.x - p.x)
      const base = local(box, scale, p.x, p.y)
      const follow = () => {
        const lift = filmOffset(screenLength, phase, t, raster ? filmTimes.get(raster) : 0) * emphasis
        return { x: base.x - Math.sin(angle) * lift, y: base.y + Math.cos(angle) * lift }
      }
      const q = follow()
      if (q.x < 0 || q.x > width || q.y < 0 || q.y > height) continue
      points.push({ ...q, follow, edge: ids.edgeId, source: ids.sourceId, target: ids.targetId })
    }
  }
  const wire = host.querySelector<HTMLElement>('[data-pet-script-effects][data-tug-point]:not([hidden])')
  if (!only && wire?.dataset.tugPoint) {
    const [x, y] = wire.dataset.tugPoint.split(',').map(Number)
    const source = layer.querySelector<HTMLElement>('[data-wire-source]')?.dataset.wireSource
    if (Number.isFinite(x + y) && x > box.left && x < box.right && y > box.top && y < box.bottom) {
      points.push({ ...local(box, scale, x, y), edge: 'pet-wire', source })
    }
  }
  if (!points.length || !width || !height) return
  inspected = 0
  let accents = 0
  for (const el of stage.querySelectorAll<HTMLElement>(conductors)) {
    if (inspected++ >= 180) break
    if (!el.dataset.nodeId && accents++ >= 20) continue
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height || rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom) continue
    const a = local(box, scale, rect.left, rect.top), b = local(box, scale, rect.right, rect.bottom)
    const id = el.dataset.nodeId ?? (el.dataset.stickerId ? 'sticker:' + el.dataset.stickerId
      : 'group:' + el.closest<HTMLElement>('[data-group-id]')?.dataset.groupId)
    cards.push({ id, left: a.x, top: a.y, right: b.x, bottom: b.y })
    if (cards.length >= 100) break
  }
  const center = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return local(box, scale, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }
  return { box, scale, points, cards, center }
}

// Paint a small transparent patch, below the actual nodes and the pet. A
// compositor fade keeps the discharge continuous without redrawing a viewport.
function strike(canvas: HTMLCanvasElement, layer: HTMLElement, contact: Contact, box: DOMRect, scale: number) {
  const ink = canvas.getContext('2d')
  if (!ink) return
  const { from, to, kind, id } = contact
  const rect = layer.getBoundingClientRect()
  const zoom = rect.width / layer.offsetWidth
  if (!(zoom > 0)) return
  const pad = 58, x = Math.min(from.x, to.x) - pad, y = Math.min(from.y, to.y) - pad
  const w = Math.ceil(Math.abs(to.x - from.x) + 2 * pad), h = Math.ceil(Math.abs(to.y - from.y) + 2 * pad)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.ceil(w * dpr)
  canvas.height = Math.ceil(h * dpr)
  canvas.style.width = w + 'px'
  canvas.style.height = h + 'px'
  canvas.style.transform = `translate(${(box.left - rect.left + x * scale) / zoom}px, ${(box.top - rect.top + y * scale) / zoom}px) scale(${scale / zoom})`
  canvas.dataset.plasmaStrike = kind
  canvas.dataset.plasmaTarget = id ?? kind
  canvas.hidden = false
  const dark = getComputedStyle(layer).colorScheme === 'dark'
  ink.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr)
  const seed = Math.random()
  const glint = ink.createRadialGradient(to.x, to.y, 0, to.x, to.y, 22)
  glint.addColorStop(0, '#ffffff')
  glint.addColorStop(.13, dark ? '#b8f5ffef' : '#6889fcec')
  glint.addColorStop(.43, '#3c9cff74')
  glint.addColorStop(1, '#385fff00')
  // Keep the root attached even as the main channel shifts. The short
  // return stroke has its own faster breakdown and a fixed contact point.
  const flash = canvas.animate([{ opacity: 0 }, { opacity: 1, offset: .14 }, { opacity: .74, offset: .46 }, { opacity: 0 }],
    { duration: 530, fill: 'forwards' })
  let frame = 0, last = -Infinity
  const update = () => {
    if (flash.playState === 'idle' || flash.playState === 'finished') return
    const ms = Number(flash.currentTime)
    if (ms - last >= 30) {
      last = ms
      ink.clearRect(x, y, w, h)
      paintStrike(ink, from.follow?.() ?? from, to, seed, dark, .97, ms * .0017)
      ink.fillStyle = glint
      ink.fillRect(to.x - 22, to.y - 22, 44, 44)
    }
    frame = requestAnimationFrame(update)
  }
  update()
  flash.oncancel = () => cancelAnimationFrame(frame)
  return flash
}

function attach(mount: Mount, canvas: HTMLCanvasElement) {
  const { host, stage, layer } = mount
  const controller = new AbortController()
  const { signal } = controller
  const start = performance.now()
  let petAt = start + 6000, nodeAt = start + 810, catAt = start + 12000
  let timer = 0, hoverTimer = 0, hover: Intent | undefined, last = -Infinity
  let actor: HTMLElement | undefined
  let companion = host.querySelector<HTMLElement>('[data-kitten]')
  let flash: Animation | undefined
  let busy = false, disposed = false
  const cue = (pose: 'spark' | 'idle') => actor?.dispatchEvent(new CustomEvent('dopi:plasma-pet', { detail: { pose } }))
  const blocked = () => document.hidden || !stage.isConnected || stage.matches(pause) ||
    !!layer.querySelector('.generation-canvas-v2__nodes[data-tidying="true"]') ||
    !!host.closest('[aria-hidden="true"], [hidden], [data-media-preview-open="true"]')
  const reaction = new MutationObserver(() => {
    if (actor && !actor.matches(ready)) changed()
  })
  function schedule(ms: number, callback: () => void = scan) {
    window.clearTimeout(timer)
    if (!disposed) timer = window.setTimeout(callback, ms)
  }
  function stopFlash() {
    flash?.cancel()
    flash = undefined
    canvas.hidden = true
    delete canvas.dataset.plasmaStrike
    delete canvas.dataset.plasmaTarget
  }
  function reset() {
    window.clearTimeout(timer)
    window.clearTimeout(hoverTimer)
    reaction.disconnect()
    stopFlash()
    cue('idle')
    busy = false
    actor = undefined
    hover = undefined
  }
  function changed() {
    reset()
    if (!blocked()) schedule(125)
  }
  function scan(intent?: Intent) {
    if (busy || blocked()) return
    const now = performance.now()
    const field = measure(mount, intent instanceof SVGPathElement ? intent : undefined)
    if (!field) {
      schedule(2500)
      return
    }
    const { points, cards, center, box, scale } = field
    const pet = host.querySelector<HTMLElement>('[data-pet-layer]:not([hidden]):not([inert]) [data-canvas-pet]')
    const available = pet?.matches(ready) && !host.querySelector(petPanels)
    let contact: Contact | undefined
    if (pet && available && (intent === 'pet' || (!intent && now >= petAt))) {
      contact = petContact(points, center(pet), intent === 'pet' ? 360 : 210)
      if (!contact) petAt = now + 3200
    }
    // The independent garden companion can still react to a nearby bolt.
    // This layer only borrows its current position, never owns the animal.
    const kitten = available && !contact && (intent === 'cat' || (!intent && now >= catAt)) &&
      companion?.matches(restingKitten) ? companion : null
    if (kitten) contact = petContact(points, center(kitten), intent === 'cat' ? 300 : 160, 'cat')
    if (!contact && (intent instanceof SVGPathElement || now >= nodeAt)) contact = nodeContact(points, cards, Math.random() < .5 ? -1 : 1)
    if (!contact || now - last < 1150) {
      if (nodeAt < now && !contact) nodeAt = now + 4800
      if (!available) petAt = Math.max(petAt, now + 3100)
      const next = Math.min(nodeAt, pet ? petAt : Infinity)
      schedule(Math.max(450, Math.min(3600, next - now)))
      return
    }
    busy = true
    last = now
    nodeAt = now + 5300 + Math.random() * 3800
    flash = strike(canvas, layer, contact, box, scale)
    if (flash) flash.onfinish = stopFlash
    if (contact.kind === 'cat' && kitten) {
      catAt = now + 65000 + Math.random() * 55000
      kitten.dispatchEvent(new Event('dopi:kitten-spark'))
    }
    if (contact.kind === 'pet' && pet) {
      petAt = now + 55000 + Math.random() * 35000
      actor = pet
      reaction.observe(pet, { attributeFilter: ['data-static-ready'] })
      cue('spark')
    }
    schedule(680, () => {
      reaction.disconnect()
      cue('idle')
      actor = undefined
      busy = false
      scan()
    })
  }
  function pointer(event: PointerEvent) {
    if (event.buttons || event.pointerType === 'touch' || actor) return
    const target = event.target
    if (!(target instanceof Element)) return
    const kitten = companion?.matches(restingKitten) ? companion.getBoundingClientRect() : undefined
    const overKitten = kitten && event.clientX >= kitten.left && event.clientX <= kitten.right &&
      event.clientY >= kitten.top && event.clientY <= kitten.bottom
    const intent = target.closest('[data-canvas-pet]') ? 'pet' : overKitten ? 'cat'
      : target instanceof SVGPathElement && target.matches(hit) ? target : undefined
    if (intent === hover) return
    hover = intent
    window.clearTimeout(hoverTimer)
    if (intent) hoverTimer = window.setTimeout(() => scan(intent), Math.max(230, last + 1170 - performance.now()))
  }
  const graph = new MutationObserver(changed)
  function observeEdges() {
    graph.disconnect()
    const edges = layer.querySelector('.generation-canvas-v2__edges')
    if (edges) graph.observe(edges, { attributes: true, subtree: true, attributeFilter: ['d'], childList: true })
  }
  observeEdges()
  const scene = new MutationObserver(records => {
    for (const record of records) {
      if (record.target === stage && record.attributeName === 'data-dragging' && !stage.matches(pause)) {
        nodeAt = Math.min(nodeAt, performance.now() + 310)
      }
      if (record.target === layer && record.type === 'childList') observeEdges()
      if (record.target === host && record.type === 'childList') companion = host.querySelector<HTMLElement>('[data-kitten]')
    }
    changed()
  })
  scene.observe(stage, { attributeFilter: ['data-panning', 'data-viewport-moving', 'data-dragging', 'data-connecting',
    'data-space-pan', 'data-dense-overview', 'data-sticker-mode'] })
  scene.observe(layer, { attributeFilter: ['style'], childList: true })
  const nodeList = layer.querySelector('.generation-canvas-v2__nodes')
  if (nodeList) scene.observe(nodeList, { attributeFilter: ['data-tidying'], childList: true })
  scene.observe(host, { childList: true })
  const workspace = host.closest('.workbench-shell__workspace')
  if (workspace) scene.observe(workspace, { attributeFilter: ['aria-hidden', 'hidden'], childList: workspace === host })
  const resize = new ResizeObserver(changed)
  resize.observe(host)
  document.addEventListener('visibilitychange', changed, { signal })
  stage.addEventListener('canvas-wire-source', changed, { signal })
  host.addEventListener('pointermove', pointer, { signal, passive: true })
  host.addEventListener('pointerdown', event => {
    hover = undefined
    window.clearTimeout(hoverTimer)
    if (actor && event.target instanceof Element && actor.contains(event.target)) changed()
  }, { signal, capture: true })
  host.addEventListener('pointerleave', () => { hover = undefined; window.clearTimeout(hoverTimer) }, { signal })
  schedule(100)
  return () => {
    disposed = true
    controller.abort()
    scene.disconnect()
    graph.disconnect()
    resize.disconnect()
    reset()
  }
}

export function PlasmaScene({ stageRef }: { stageRef: RefObject<HTMLDivElement | null> }) {
  const [mount, setMount] = useState<Mount>()
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const stage = stageRef.current
    const host = stage?.closest<HTMLElement>('.workbench-generation__canvas') ?? stage
    const layer = stage?.querySelector<HTMLElement>('.generation-canvas-v2__canvas')
    if (stage && host && layer) setMount({ stage, host, layer })
  }, [stageRef])
  useLayoutEffect(() => {
    if (mount && canvas.current) return attach(mount, canvas.current)
  }, [mount])
  if (!mount) return null
  return createPortal(<canvas ref={canvas} hidden aria-hidden="true" width={1} height={1}
    style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', zIndex: 2, pointerEvents: 'none' }} />, mount.layer)
}
