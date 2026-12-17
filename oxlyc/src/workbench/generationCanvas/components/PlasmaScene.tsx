import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { filmOffset, filmTimes, paintStrike } from './cinematicPlasma'
import { phaseFor } from './connectionFlow'
import { FilmKitten } from './pet/FilmKitten'
import type { PlasmaPose } from './pet/usePetPlasma'
import { distance, moving, petPanels } from './pet/petStage'
import type { PetPoint as Point, PetRect } from './pet/petPaths'
import { catPerch, leap, leapDuration, nodeContact, petContact, type Contact, type Conductor, type Perch, type WirePoint } from './plasmaInteraction'

type Mount = { stage: HTMLElement; host: HTMLElement; layer: HTMLElement }
type Pose = 'rest' | 'startled' | 'jump' | 'cuddle'
type Cue = PlasmaPose | 'idle'
type Intent = 'cat' | 'pet' | 'return' | SVGPathElement
const hit = '.generation-canvas-v2__edge-hit'
const conductors = '.generation-canvas-v2-node[data-node-id], .canvas-node-sticker[data-sticker-id], .generation-canvas-v2__group-box-label'
const controls = [
  '[data-canvas-node-title]', '[data-node-floating-toolbar]', '[data-shot-blocking-entry]', '[data-inline-composer]', '[data-expanded-node-prompt]',
  '.generation-canvas-v2__selection-toolbar', '.generation-canvas-v2__navigation-stack', '.generation-canvas-v2__zoom-bar',
  '.generation-canvas-v2__minimap', '.canvas-category-strip', '.canvas-scene-switcher', petPanels,
].join(',')
// The belly settles on the rim with the paws hanging four pixels below.
// The upright pose has its weight on the feet instead.
const restLift = 12
const homeOf = (p: Point) => ({ x: p.x, y: p.y - restLift })
const ready = '[data-static-ready="true"]'
const pause = moving + ', [data-dense-overview="true"], [data-sticker-mode="true"]'
const local = (box: DOMRect, scale: number, x: number, y: number) => ({ x: (x - box.left) / scale, y: (y - box.top) / scale })

// Hit paths already describe the live editor geometry, including anchors on
// non-image cards. Sample a bounded set on layout changes and on interaction,
// never in the kitten's animation loop.
function measure({ stage, host, layer }: Mount, only?: SVGPathElement) {
  const box = host.getBoundingClientRect()
  const scale = box.width / host.clientWidth || 1
  const width = host.clientWidth, height = host.clientHeight
  const points: WirePoint[] = []
  const cards: Conductor[] = []
  const nodes = new Map<string, HTMLElement>()
  const obstacles: PetRect[] = []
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
    cards.push({ id, left: a.x, top: a.y, right: b.x, bottom: b.y, accent: !el.dataset.nodeId })
    if (el.dataset.nodeId) nodes.set(id, el)
    if (cards.length >= 100) break
  }
  if (!only && host.querySelector('[data-canvas-pet]')) {
    for (const el of host.querySelectorAll<HTMLElement>(controls)) {
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height || rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom) continue
      const a = local(box, scale, rect.left, rect.top), b = local(box, scale, rect.right, rect.bottom)
      obstacles.push({ left: a.x, top: a.y, right: b.x, bottom: b.y })
      if (obstacles.length >= 150) break
    }
  }
  const center = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return local(box, scale, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }
  return { box, scale, width, height, points, cards, center, nodes, obstacles }
}

// Paint a small transparent patch, below the actual nodes and the pet. A
// compositor fade keeps the discharge continuous without redrawing a viewport.
function strike(canvas: HTMLCanvasElement, layer: HTMLElement, contact: Contact, box: DOMRect, scale: number) {
  const ink = canvas.getContext('2d')
  if (!ink) return
  const { from, via, to, kind, id } = contact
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
      paintStrike(ink, from.follow?.() ?? from, via ?? to, seed, dark, .97, ms * .0017)
      if (via) paintStrike(ink, via, to, (seed + .41) % 1, dark, .88, ms * .0017)
      ink.fillStyle = glint
      ink.fillRect(to.x - 22, to.y - 22, 44, 44)
    }
    frame = requestAnimationFrame(update)
  }
  update()
  flash.oncancel = () => cancelAnimationFrame(frame)
  return flash
}

const position = (p: Point, flip: boolean, turn = 0, size = 1) =>
  `translate3d(${p.x - 26}px,${p.y - 26}px,0) rotate(${turn}rad) scale(${flip ? -size : size},${size})`

function attach(mount: Mount, canvas: HTMLCanvasElement, cat: HTMLDivElement, pose: (next: Pose) => void) {
  const { host, stage, layer } = mount
  const controller = new AbortController()
  const { signal } = controller
  const start = performance.now()
  let catAt = start + 2150, petAt = start + 6000, nodeAt = start + 810
  let sparked = false
  let timer = 0, hoverTimer = 0, hover: Intent | undefined, last = -Infinity
  let actor: HTMLElement | undefined, perch: Perch | undefined
  let seat: HTMLElement | undefined
  let facingRight = false
  let flash: Animation | undefined, flight: Animation | undefined
  let busy = false, disposed = false, origin: DOMRect | undefined, ratio = 1
  const cue = (value: Cue) => actor?.dispatchEvent(new CustomEvent('dopi:plasma-pet', { detail: { pose: value } }))
  const blocked = () => document.hidden || !stage.isConnected || stage.matches(pause) ||
    !!layer.querySelector('.generation-canvas-v2__nodes[data-tidying="true"]') ||
    !!host.closest('[aria-hidden="true"], [hidden], [data-media-preview-open="true"]')
  const reaction = new MutationObserver(() => {
    if (actor && !actor.matches(ready)) changed()
  })
  // A walk, a handoff or a working pose can end between two idle scans.
  // Catch the first free moment without polling or interrupting the pet.
  const waiting = new MutationObserver(records => {
    const pet = records[0]?.target
    if (!busy && pet instanceof HTMLElement && pet.matches(ready) && !blocked() && performance.now() >= catAt) schedule(80)
  })
  const anchor = new MutationObserver(changed)
  function hideCat() {
    anchor.disconnect()
    waiting.disconnect()
    seat = undefined
    cat.hidden = true
    delete cat.dataset.plasmaCat
    delete cat.dataset.plasmaPerch
  }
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
    flight?.cancel()
    flight = undefined
    if (busy) cue('idle')
    busy = false
    actor = undefined
    hideCat()
    hover = undefined
  }
  function changed() {
    reset()
    if (!blocked()) schedule(125)
  }
  function show(at: Point, direction: boolean, state: Pose, returning = false) {
    facingRight = direction
    const transform = position(state === 'startled' ? { ...at, y: at.y + restLift - 21 } : at, direction)
    const name = returning ? 'return' : state
    if (cat.style.transform !== transform) cat.style.transform = transform
    if (cat.dataset.plasmaCat !== name) { cat.dataset.plasmaCat = name; pose(state) }
    if (cat.hidden) cat.hidden = false
    if (perch && state !== 'jump') cat.dataset.plasmaPerch = perch.id
    else delete cat.dataset.plasmaPerch
  }
  // Track just the supporting element while the camera is moving. Reading
  // its rendered width also covers a change of node type or scale.
  function followCamera() {
    if (!seat?.isConnected || !origin || !perch || actor || cat.hidden || cat.dataset.plasmaCat !== 'rest' || document.hidden) return false
    const rect = seat.getBoundingClientRect()
    const p = local(origin, ratio, rect.left + rect.width * perch.fraction, rect.top)
    if (Math.min(perch.fraction, 1 - perch.fraction) * rect.width / ratio < 26 ||
      p.x < 26 || p.x > host.clientWidth - 26 || p.y < 40 || p.y > host.clientHeight) return false
    perch.x = p.x
    perch.y = p.y
    cat.style.transform = position(homeOf(perch), facingRight)
    if (flash) stopFlash()
    busy = false
    window.clearTimeout(hoverTimer)
    hover = undefined
    schedule(100)
    return true
  }
  function involve(pet: HTMLElement) {
    actor = pet
    reaction.observe(pet, { attributeFilter: ['data-static-ready'] })
  }
  function finish() {
    reaction.disconnect()
    cue('idle')
    actor = undefined
    busy = false
  }
  function jump(from: Point, to: Point, returning: boolean, done: () => void) {
    const right = to.x > from.x
    show(from, right, 'jump', returning)
    const duration = leapDuration(from, to)
    const frames = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24, p = leap(from, to, t)
      const size = .82 + Math.sin(Math.PI * t) * .27
      return { transform: position(p, right, p.turn, size) }
    })
    flight = cat.animate(frames, { duration, fill: 'forwards' })
    const current = flight
    current.onfinish = () => {
      if (current !== flight) return
      current.cancel()
      flight = undefined
      done()
    }
  }
  function cuddle(pet: HTMLElement, home: Point, center: (el: Element) => Point) {
    involve(pet)
    const palm = () => {
      const hands = pet.querySelector('[data-cat-cradle]')
      return hands && pet.matches(ready) && pet.isConnected && !blocked() ? center(hands) : null
    }
    function release() {
      const arms = palm()
      if (!arms || !seat?.isConnected) return changed()
      cue('release')
      jump(arms, home, true, () => {
        if (!seat?.isConnected) return changed()
        show(home, arms.x > home.x, 'rest')
        finish()
        // On landing, charge can jump back from the line to a nearby hand.
        // Check before the actor resumes her next outing. Later encounters
        // vary, and respect the independent pet cooldown.
        const now = performance.now()
        if (now >= petAt && (!sparked || Math.random() < .48)) scan('return')
        else {
          if (now >= petAt) petAt = now + 28000
          schedule(850)
        }
      })
    }
    function caught() {
      if (!palm()) return changed()
      cat.hidden = true
      delete cat.dataset.plasmaCat
      cue('catch')
      schedule(560, () => {
        if (!palm()) return changed()
        cue('stroke')
        schedule(2400, release)
      })
    }
    cue('reach')
    schedule(325, () => {
      const target = palm()
      if (!target) return changed()
      jump(home, target, false, caught)
    })
  }
  function scan(intent?: Intent) {
    if (busy || blocked()) return
    const now = performance.now()
    const field = measure(mount, intent instanceof SVGPathElement ? intent : undefined)
    if (!field) {
      if (!(intent instanceof SVGPathElement)) { hideCat(); perch = undefined }
      schedule(2500)
      return
    }
    const { points, cards, center, box, scale } = field
    origin = box
    ratio = scale
    const pet = host.querySelector<HTMLElement>('[data-pet-layer]:not([hidden]):not([inert]) [data-canvas-pet]')
    const friend = pet && center(pet)
    const available = pet?.matches(ready) && !host.querySelector(petPanels)
    if (!(intent instanceof SVGPathElement)) {
      waiting.disconnect()
      perch = friend ? catPerch(points, cards, friend, field, perch) : undefined
      const node = perch && field.nodes.get(perch.id)
      if (node && perch && friend) {
        if (node !== seat) {
          anchor.disconnect()
          seat = node
          anchor.observe(node, { attributeFilter: ['style', 'data-node-id', 'data-selected', 'hidden'] })
        }
        if (!available && pet && perch.contact) waiting.observe(pet, { attributeFilter: ['data-static-ready'] })
        show(homeOf(perch), friend.x > perch.x, 'rest')
      } else hideCat()
    }
    let contact: Contact | undefined
    if (perch?.contact && friend && (intent === 'cat' || (!intent && available && now >= catAt))) {
      contact = perch.contact
    } else if ((!intent || intent === 'pet' || intent === 'return') && available && friend && (intent || now >= petAt)) {
      contact = petContact(points, friend, intent === 'pet' ? 360 : intent === 'return' ? 300 : 210)
      if (!contact) petAt = now + 3200
    }
    if (!contact && (intent instanceof SVGPathElement || now >= nodeAt)) contact = nodeContact(points, cards, Math.random() < .5 ? -1 : 1)
    if (!contact || now - last < 1150) {
      if (nodeAt < now && !contact) nodeAt = now + 4800
      if (!available) petAt = Math.max(petAt, now + 3100)
      const nextCat = perch?.contact && (available || now < catAt) ? catAt : Infinity
      const next = Math.min(nodeAt, nextCat, pet ? petAt : Infinity)
      schedule(Math.max(450, Math.min(3600, next - now)))
      return
    }
    busy = true
    last = now
    nodeAt = now + 5300 + Math.random() * 3800
    flash = strike(canvas, layer, contact, box, scale)
    if (flash) flash.onfinish = stopFlash
    if (contact.kind === 'pet' && pet) {
      sparked = true
      petAt = now + 55000 + Math.random() * 35000
      involve(pet)
      cue('spark')
    }
    if (contact.kind === 'cat' && perch && pet && friend) {
      const home = homeOf(perch)
      show(home, friend.x > home.x, 'startled')
      catAt = now + 65000 + Math.random() * 55000
      if (available) return cuddle(pet, home, center)
      flight = cat.animate([{ translate: '0 0' }, { translate: '0 -16px' }, { translate: '0 0' }], { duration: 440 })
    }
    schedule(680, () => {
      finish()
      scan()
    })
  }
  function pointer(event: PointerEvent) {
    if (event.buttons || event.pointerType === 'touch' || !origin || actor) return
    const target = event.target
    if (!(target instanceof Element)) return
    const p = local(origin, ratio, event.clientX, event.clientY)
    const intent = !cat.hidden && perch && distance(p, homeOf(perch)) < 26 ? 'cat'
      : target.closest('[data-canvas-pet]') ? 'pet'
        : target instanceof SVGPathElement && target.matches(hit) ? target : undefined
    if (intent === hover) return
    hover = intent
    window.clearTimeout(hoverTimer)
    if (intent) hoverTimer = window.setTimeout(() => scan(intent), Math.max(230, last + 1170 - performance.now()))
  }
  // Limit node observation to the seat's own geometry and selection.
  // Progress, video and icon updates inside the card should not interrupt a leap.
  const graph = new MutationObserver(changed)
  function observeEdges() {
    graph.disconnect()
    const edges = layer.querySelector('.generation-canvas-v2__edges')
    if (edges) graph.observe(edges, { attributes: true, subtree: true, attributeFilter: ['d'], childList: true })
  }
  observeEdges()
  const scene = new MutationObserver(records => {
    if (records.every(record => record.type === 'attributes' &&
      (record.target === layer || (record.target === stage &&
        ['data-panning', 'data-viewport-moving', 'data-space-pan'].includes(record.attributeName ?? '')))) && followCamera()) return
    for (const record of records) {
      if (record.target === stage && record.attributeName === 'data-dragging' && !stage.matches(pause)) {
        nodeAt = Math.min(nodeAt, performance.now() + 310)
      }
      if (record.target === layer && record.type === 'childList') observeEdges()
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

export function PlasmaScene({ stageRef }: { stageRef: RefObject<HTMLDivElement> }) {
  const [mount, setMount] = useState<Mount>()
  const [pose, setPose] = useState<Pose>('rest')
  const canvas = useRef<HTMLCanvasElement>(null)
  const kitten = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const stage = stageRef.current
    const host = stage?.closest<HTMLElement>('.workbench-generation__canvas') ?? stage
    const layer = stage?.querySelector<HTMLElement>('.generation-canvas-v2__canvas')
    if (stage && host && layer) setMount({ stage, host, layer })
  }, [stageRef])
  useLayoutEffect(() => {
    if (mount && canvas.current && kitten.current) return attach(mount, canvas.current, kitten.current, setPose)
  }, [mount])
  if (!mount) return null
  return <>
    {createPortal(<canvas ref={canvas} hidden aria-hidden="true" width={1} height={1}
      style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', zIndex: 2, pointerEvents: 'none' }} />, mount.layer)}
    {createPortal(<div ref={kitten} hidden aria-hidden="true"
      style={{ position: 'absolute', left: 0, top: 0, width: 52, height: 52, zIndex: 15,
        filter: 'drop-shadow(0 2px 3px #14132d66)', pointerEvents: 'none' }}>
      <FilmKitten pose={pose} />
    </div>, mount.host)}
  </>
}
