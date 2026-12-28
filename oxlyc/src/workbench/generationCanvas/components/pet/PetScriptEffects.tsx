import { useContext, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { OxlycColorSchemeContext } from '../../../../theme/colorScheme'
import { connectionFlowRate, useConnectionHighlightSpeed, useConnectionStyle, useConnectionRevealDelay,
  useFlowStyle, useFlowColor, useFilmInteraction, type ConnectionStyle, type FlowColor, type FlowStyle } from '../connectionHighlightPreference'
import { isDecoratedStyle, revealProgress } from '../connectionThemes'
import { createPetWireSurface } from './petWireSurface'
import type { ConnectionAnchorSide } from '../../store/canvasStoreTypes'
import { isCanvasInteractiveTarget, isCanvasPointerLockedTarget } from '../canvasPointerGestureModel'
import type { PetPoint, PetRect } from './petPaths'
import { moving, petPanels } from './petStage'
import { isPetTravelling } from './petGait'
import { readBowAnchor, bowInMotion, visibleBowSprite } from './petBowAnchor'
import { clamp, hitRibbon, paintScriptRibbon, scriptCurve, scriptOrigin, type ScriptLink, type ScriptOrigin, type ScriptTug } from './petScriptPaint'
import { ARRIVAL_MS, colors, paintScriptCard, RELEASE_MS, type ScriptLanding } from './petScriptPaintCard'

type Props = {
  host: HTMLElement
  actor: HTMLButtonElement
  nodeId?: string
  side?: ConnectionAnchorSide
  active: boolean
  preview: boolean
  runKey?: string
  landing?: ScriptLanding
  onTug: () => void
  onLanded: (id: string) => void
  lightweight: boolean
}

type Scene = Props & { art: ConnectionStyle; delay: number; dark: boolean; flow: FlowStyle; rate: number; color: FlowColor; started: number }
type Flight = { item: ScriptLanding; started: number; from?: PetPoint; deadline: number; landed: boolean }
type Pull = ScriptTug & { pointerId: number }
const blank = '.generation-canvas-v2__stage, .generation-canvas-v2__canvas, .generation-canvas-v2__nodes'

/** Mirrors the real DOM camera, including CSS-only drag previews. No graph edges
 * or undo records are involved. Even a hidden canvas must drain the delivery. */
function attach(canvas: HTMLCanvasElement, host: HTMLElement, actor: HTMLButtonElement) {
  const context = canvas.getContext('2d')
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const layer = actor.closest<HTMLElement>('[data-pet-layer]')
  const stage = host.querySelector('.generation-canvas-v2__stage')
  const camera = stage?.querySelector('.generation-canvas-v2__canvas')
  const nodes = camera?.querySelector('.generation-canvas-v2__nodes')
  const abort = new AbortController()
  const { signal } = abort
  const options = { signal, capture: true }
  const wire = createPetWireSurface(host)
  let props: Scene
  const flights = new Map<string, Flight>()
  let frame = 0, previous = 0, lastDelivery: string | undefined
  let source: Element | null = null, icon: Element | null = null
  let strand: PetPoint[] = [], pull: Pull | undefined
  let width = 0, height = 0, retractSince: number | undefined
  let disposed = false, dirty = true, stalled = false, watching = false
  let hostBox: DOMRect, scale = 1, origin: ScriptOrigin | undefined
  let onStage: ScriptLink | undefined
  let speech: PetRect | undefined

  function deliver(id: string) {
    const flight = flights.get(id)
    if (!flight || flight.landed || disposed) return
    window.clearTimeout(flight.deadline)
    flight.landed = true
    props.onLanded(id)
  }
  function drain() {
    for (const id of flights.keys()) deliver(id)
    flights.clear()
  }
  function queue() {
    if (!disposed && !frame && !document.hidden && (props?.active || flights.size || retractSince != null)) {
      frame = requestAnimationFrame(paint)
    }
  }
  function invalidate() {
    dirty = true
    queue()
  }
  const resize = new ResizeObserver(invalidate)
  const changes = new MutationObserver(records => {
    // The live camera may update after our frame callback. Cancel its transform
    // before compositing so the wire never jumps away from the foreground bow.
    if (hostBox && !canvas.hidden && records.some(record => record.target === camera)) wire?.align(hostBox)
    // A newly mounted rig can get the later frame callback. If it just changed
    // the cheek pivot or the painted cell, follow it before this frame commits
    // and requeue behind the rig from then on.
    if (!canvas.hidden && previous === document.timeline.currentTime &&
      records.some(({ target }) => target instanceof HTMLCanvasElement && target.hasAttribute('data-pet-rig'))) {
      dirty = true
      cancelAnimationFrame(frame)
      paint(previous)
      return
    }
    invalidate()
  })
  const sourceChanges = new MutationObserver(invalidate)
  function bindSource() {
    if (source) resize.unobserve(source)
    sourceChanges.disconnect()
    source = props.nodeId ? host.querySelector('.generation-canvas-v2-node[data-node-id="' + CSS.escape(props.nodeId) + '"]') : null
    icon = source?.querySelector('[data-script-icon]') ?? null
    if (source) {
      resize.observe(source)
      sourceChanges.observe(source, { attributeFilter: ['style', 'hidden', 'data-node-id'], childList: true })
    }
    invalidate()
  }
  const tree = new MutationObserver(() => {
    if (!source?.isConnected || (icon && !icon.isConnected)) bindSource()
    else invalidate()
  })

  // A completed conversation can still own the document reference for the
  // rest of the session. Stop watching the camera while the ribbon is at rest.
  function watch() {
    watching = true
    resize.observe(host)
    resize.observe(actor)
    changes.observe(actor, { attributeFilter: ['style', 'data-pet-pose', 'data-work-action', 'data-pet-outfit', 'data-left',
      'data-carrying', 'data-pet-cheek', 'data-pose', 'data-pet-rig', 'data-pet-drawing', 'data-outfit', 'data-action',
      'data-pet-catching', 'data-layout', 'data-pet-knock'],
      childList: true, subtree: true })
    if (layer) changes.observe(layer, { attributeFilter: ['hidden', 'inert', 'data-playing', 'data-offered'] })
    if (camera) changes.observe(camera, { attributeFilter: ['style'] })
    if (stage) changes.observe(stage, { attributeFilter: ['style', 'data-viewport-moving', 'data-dragging', 'data-panning', 'data-connecting', 'data-space-pan', 'data-edges-hidden'] })
    if (nodes) tree.observe(nodes, { childList: true })
    bindSource()
  }
  function unwatch() {
    watching = false
    resize.disconnect()
    changes.disconnect()
    tree.disconnect()
    sourceChanges.disconnect()
    source = icon = null
  }

  function point(x: number, y: number) {
    return { x: (x - hostBox.left) / scale, y: (y - hostBox.top) / scale }
  }
  function measure(el: Element | null, includeOutside = false) {
    if (!el?.isConnected) return
    const box = el.getBoundingClientRect()
    const { x: left, y: top } = point(box.left, box.top)
    const { x: right, y: bottom } = point(box.right, box.bottom)
    if (!box.width || !box.height || (!includeOutside && (right <= 0 || bottom <= 0 || left >= width || top >= height))) return
    return { left, top, right, bottom }
  }
  function deliveryTarget() {
    const tray = measure(host.querySelector('[data-pet-script-tray]'))
    if (tray) return { x: (tray.left + tray.right) / 2, y: (tray.top + tray.bottom) / 2 }
    // If the user closes the tray, finish at the canvas edge below the title bar.
    const entry = host.closest('.workbench-shell')?.querySelector('.drama-entry')?.getBoundingClientRect()
    if (!entry?.width) return
    const { x } = point(entry.left + entry.width / 2, entry.bottom)
    return { x: Math.max(0, Math.min(width, x)), y: 0 }
  }
  function readLayout() {
    dirty = false
    hostBox = host.getBoundingClientRect()
    wire?.align(hostBox)
    width = host.clientWidth
    height = host.clientHeight
    scale = hostBox.width / width || 1
    const sprite = visibleBowSprite(actor)
    const rect = measure(sprite || actor)
    onStage = rect && readBowAnchor(actor, sprite, rect, point)
    speech = measure(actor.querySelector('.pet-aside') || actor.querySelector('.pet-duty'))
    origin = undefined
    if (!onStage || !rect || !width || !height) return
    if (icon && !icon.isConnected) icon = null
    icon ??= source?.querySelector('[data-script-icon]') ?? null
    const card = !source && props.side && props.nodeId ? wire?.virtualCard(props.nodeId, hostBox) : measure(icon || source, !!props.side)
    if (card) origin = scriptOrigin(card, onStage.pin, width, height, !!icon, props.side, (rect.left + rect.right) / 2, !!props.side)
  }
  function prepare() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2_800_000 / (width * height)))
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio))
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    context?.setTransform(w / width, 0, 0, h / height, 0, 0)
  }
  function hide() {
    wire?.hide()
    strand = []
    cancelPull()
    if (watching && !props.active && !flights.size) {
      retractSince = undefined
      unwatch()
    }
    if (!canvas.hidden) {
      canvas.hidden = true
      canvas.dataset.petScriptEffects = ''
      delete canvas.dataset.tugPoint
      // Release a large high-DPI buffer when the task is not visible.
      canvas.width = canvas.height = 1
      dirty = true
    }
  }

  function paint(now: number) {
    frame = 0
    try {
      if (!context || stalled || document.hidden || !actor.isConnected || layer?.hidden || layer?.dataset.playing === 'true') {
        hide()
        drain()
        return
      }
      const quiet = props.lightweight || motion.matches
      const movingStage = stage?.matches(moving)
      // Web Animations move the actor without mutating its inline transform.
      // Follow the animated bounds even when the wire's own lights are off.
      const travelling = isPetTravelling(actor) || bowInMotion(actor)
      if (!dirty && !travelling && !movingStage && now - previous < (flights.size ? 20 : 33)) { queue(); return }
      previous = now
      if (dirty || movingStage || travelling) readLayout()
      if (!onStage || !width || !height) { hide(); drain(); return }
      if (retractSince != null && (quiet || now - retractSince > 640)) retractSince = undefined
      const ribbon = !!origin && !stage?.hasAttribute('data-edges-hidden') && (props.active || retractSince != null)
      const target = flights.size && !quiet ? deliveryTarget() : undefined
      if (flights.size && !target) drain()
      if (!ribbon && !flights.size) { hide(); return }
      const recent = flights.size ? Array.from(flights.values()).at(-1) : undefined
      const obstacle = target ? measure(host.querySelector(petPanels)) : undefined
      prepare()
      canvas.hidden = false
      const visible = ribbon ? (flights.size ? 'ribbon flight' : 'ribbon') : 'flight'
      if (canvas.dataset.petScriptEffects !== visible) canvas.dataset.petScriptEffects = visible
      context.clearRect(0, 0, width, height)
      if (pull?.released != null && now - pull.released > 1200) pull = undefined
      if (quiet || movingStage || !ribbon || retractSince != null) cancelPull()
      strand = []
      if (ribbon && origin && wire) {
        const { art, dark, delay, flow, rate, color, started } = props
        const progress = quiet || flow === 'off' ? 1 : props.preview ? 0 : revealProgress(now - started, delay)
        const endpoint = props.active && !props.preview && isDecoratedStyle(art) ? props.nodeId : undefined
        wire.prepare(width, height, canvas.width, canvas.height, art, endpoint)
        const pen = wire.ctx
        pen.save()
        if (speech) {
          pen.beginPath()
          pen.rect(0, 0, width, height)
          pen.roundRect(speech.left, speech.top, speech.right - speech.left, speech.bottom - speech.top, 15)
          pen.clip('evenodd')
        }
        const retract = retractSince == null ? 0 : clamp((now - retractSince) / 640)
        const pulse = recent && { age: Math.max(0, now - recent.started), tint: colors[recent.item.category][2] }
        strand = paintScriptRibbon(pen, context, { art, dark, progress, flow, rate, color, sourceId: props.nodeId ?? '' },
          onStage, origin, quiet || movingStage ? 0 : now, pull, pulse, retract)
        pen.restore()
      } else wire?.hide()
      if (strand.length && !quiet && !movingStage && props.active) {
        const p = strand[Math.floor(strand.length / 2)]
        const midpoint = [Math.round(p.x * scale + hostBox.left), Math.round(p.y * scale + hostBox.top)].join(',')
        if (canvas.dataset.tugPoint !== midpoint) canvas.dataset.tugPoint = midpoint
      } else if (canvas.hasAttribute('data-tug-point')) delete canvas.dataset.tugPoint
      if (target) {
        for (const [id, flight] of flights) {
          const travel = Math.max(0, now - flight.started)
          if (travel >= RELEASE_MS) flight.from ??= onStage.hand
          paintScriptCard(context, flight.item, flight.from || onStage.hand, target, travel, width, height, obstacle)
          if (travel >= ARRIVAL_MS) deliver(id)
          if (travel >= ARRIVAL_MS + 340) flights.delete(id)
        }
      }
      const animateWire = (props.flow !== 'off' || !!pull) && !movingStage
      const followWire = travelling || (!quiet && (animateWire || retractSince != null))
      if (flights.size || (ribbon && followWire)) queue()
      else if (!ribbon) hide()
    } catch (error) {
      stalled = true
      hide()
      console.warn('[canvas:pet] Script decoration unavailable', error)
      drain()
    }
  }

  function cancelPull() {
    const held = pull
    pull = undefined
    if (held && canvas.hasPointerCapture(held.pointerId)) canvas.releasePointerCapture(held.pointerId)
  }
  function grab(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
        event.defaultPrevented || !strand.length || !props.active || props.lightweight || motion.matches ||
        !stage || stage.matches(moving + ', [data-sticker-mode="true"]') || !actor.isConnected ||
        !(event.target instanceof Element) || !event.target.matches(blank) || !stage.contains(event.target) ||
        isCanvasInteractiveTarget(event.target) || isCanvasPointerLockedTarget(event.target)) return
    const p = point(event.clientX, event.clientY)
    if (speech && p.x >= speech.left && p.x <= speech.right && p.y >= speech.top && p.y <= speech.bottom) return
    const t = hitRibbon(strand, p, event.pointerType === 'touch' ? 13 : 9)
    if (t === undefined) return
    canvas.setPointerCapture(event.pointerId)
    event.preventDefault()
    event.stopPropagation()
    pull = { pointerId: event.pointerId, t, dy: 0 }
    queue()
  }
  function bend(event: PointerEvent) {
    if (!pull || pull.released != null || pull.pointerId !== event.pointerId || !origin || !onStage) return
    const plain = scriptCurve(origin, onStage.pin, pull.t, performance.now())
    const cursor = point(event.clientX, event.clientY)
    pull.dx = clamp(cursor.x - plain.x, -74, 74)
    pull.dy = clamp(cursor.y - plain.y, -68, 74)
    event.stopPropagation()
    queue()
  }
  function release(event: PointerEvent) {
    if (!pull || pull.pointerId !== event.pointerId || pull.released != null) return
    if (event.type !== 'pointerup') { cancelPull(); return }
    pull.released = performance.now()
    event.stopPropagation()
    props.onTug()
    queue()
  }
  function visibility() {
    if (document.hidden) { hide(); drain() }
    else invalidate()
  }
  host.addEventListener('pointerdown', grab, options)
  function appearance(event: Event) {
    if (watching && event.target instanceof Element &&
      event.target.matches('.pet-aside, .pet-character, .pet-offer-art, .pet-knocking, .canvas-pet-sprite')) invalidate()
  }
  for (const event of ['animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel']) {
    actor.addEventListener(event, appearance, options)
  }
  canvas.addEventListener('pointermove', bend, options)
  canvas.addEventListener('pointerup', release, options)
  canvas.addEventListener('pointercancel', release, options)
  canvas.addEventListener('lostpointercapture', release, options)
  window.addEventListener('blur', cancelPull, options)
  document.addEventListener('visibilitychange', visibility, options)
  motion.addEventListener('change', invalidate, options)

  return {
    update(next: Scene) {
      const wasActive = props?.active
      const sourceChanged = props?.nodeId !== next.nodeId
      const redrawn = props?.lightweight !== next.lightweight || props?.side !== next.side ||
        props?.preview !== next.preview || props?.art !== next.art || props?.dark !== next.dark ||
        props?.flow !== next.flow || props?.delay !== next.delay || props?.rate !== next.rate || props?.color !== next.color
      props = next
      if (wasActive && !next.active && !next.lightweight && !motion.matches) retractSince = performance.now()
      if (next.active || sourceChanged) retractSince = undefined
      if (next.landing?.id !== lastDelivery) {
        lastDelivery = next.landing?.id
        if (next.landing && !flights.has(next.landing.id)) {
          const item = next.landing
          // A backgrounded window may stop receiving animation frames.
          const skip = document.hidden || !context || stalled
          const deadline = window.setTimeout(() => {
            deliver(item.id)
            if (skip) flights.delete(item.id)
          }, skip ? 0 : ARRIVAL_MS + 120)
          flights.set(item.id, { item, started: performance.now(), deadline, landed: false })
        }
        invalidate()
      }
      if (!next.active && !flights.size && retractSince == null) hide()
      else if (!watching) watch()
      else if (sourceChanged) bindSource()
      else if (redrawn || wasActive !== next.active) invalidate()
    },
    dispose() {
      disposed = true
      wire?.dispose()
      abort.abort()
      cancelPull()
      unwatch()
      cancelAnimationFrame(frame)
      for (const flight of flights.values()) window.clearTimeout(flight.deadline)
      flights.clear()
    },
  }
}

export function PetScriptEffects(props: Props) {
  const { host, actor, runKey } = props
  const ref = useRef<HTMLCanvasElement>(null)
  const scene = useRef<ReturnType<typeof attach>>(undefined)
  // A draft can become a turn, then an asset run. Reset its delivery queue
  // for each run but keep the reveal clock on the same live connection.
  const reveal = useRef<{ node?: string; started: number }>({ started: 0 })
  useLayoutEffect(() => {
    if (!ref.current) return
    const runtime = attach(ref.current, host, actor)
    scene.current = runtime
    return () => { runtime.dispose(); scene.current = undefined }
  }, [host, actor, runKey])
  const art = useConnectionStyle()
  const delay = useConnectionRevealDelay()
  const selectedFlow = useFlowStyle()
  const interaction = useFilmInteraction()
  const flow = art === 'plasmaFilm' ? (interaction ? 'stream' : 'off') : selectedFlow
  const color = useFlowColor()
  const speed = useConnectionHighlightSpeed()
  const rate = art === 'plasmaFilm' ? 1 : connectionFlowRate(speed)
  const dark = useContext(OxlycColorSchemeContext)?.isDark
  useLayoutEffect(() => {
    const node = props.active && !props.preview ? props.nodeId : undefined
    if (node !== reveal.current.node) reveal.current = { node, started: node ? performance.now() : reveal.current.started }
    scene.current?.update({ ...props, art, delay, flow, rate, color, started: reveal.current.started,
      dark: dark ?? getComputedStyle(host).colorScheme === 'dark' })
  })
  return createPortal(<canvas ref={ref} data-pet-script-effects="" aria-hidden="true" width={1} height={1}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 15 }} />, host)
}
