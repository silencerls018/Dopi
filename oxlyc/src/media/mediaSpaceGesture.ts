import { canvasDragExceededThreshold } from '../workbench/generationCanvas/components/canvasPointerGestureModel'
import { playingCanvasAudio } from './audioWaveformSession'

export const MEDIA_SPACE_TAP_MS = 250
export const MEDIA_SPACE_START_EVENT = 'oxlyc:media-space-start'
type Preview = (hovered: Element) => (() => void) | null
type Pan = { start: () => void; end: () => void }
type Point = { clientX: number; clientY: number }
type Press = {
  started: number; origin: Point | null; cancelled: boolean
  preview?: { element: HTMLElement; resolve: Preview; activate: () => void; hovered: Element }
  audio?: HTMLAudioElement
  pan?: Pan
}
function createGestures(document: Document) {
  const window = document.defaultView!
  const previews = new Map<HTMLElement, Preview>()
  const canvases = new Map<HTMLElement, Pan>()
  let pointer: Point | null = null
  let pointerButtons = 0
  let listening = false
  let press: Press | null = null

  const isSpace = (event: KeyboardEvent) => event.code === 'Space' || event.key === ' '
  const editable = (target: EventTarget | null) => target instanceof window.HTMLElement &&
    (target.isContentEditable || Boolean(target.closest('input, textarea, select, .ProseMirror')))
  const modified = (event: KeyboardEvent) => event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
  function hoveredElement() {
    // In the separate asset window Chromium can retain :hover on the previously focused tile.
    if (pointer && document.querySelector('dialog.drama-workspace[open]')) {
      return document.elementFromPoint(pointer.clientX, pointer.clientY)
    }
    return Array.from(document.querySelectorAll(':hover')).at(-1)
  }
  // The asset picker focuses its search field on open. Keep typing in the field
  // until the pointer is actually over a previewable asset in that workspace.
  function editingOwnsSpace(event: KeyboardEvent, hovered: Element | null | undefined) {
    if (!editable(event.target)) return false
    const workspace = (event.target as HTMLElement).closest('.drama-workspace')
    return !workspace || !hovered?.closest('[data-drama-preview-src]') || !workspace.contains(hovered)
  }
  function spaceTarget(event: KeyboardEvent) {
    const hovered = hoveredElement()
    const focus = event.target instanceof window.HTMLElement ? event.target : null
    // A keyboard-selected asset remains available after the pointer leaves the board.
    // Hovering another card or a control still targets the item under the pointer.
    if (focus?.matches('[data-drama-preview-src], .drama-art, .drama-name') &&
      focus.closest('[data-drama-preview-src]') && !focus.closest('[inert]') &&
      !hovered?.closest('.drama-card, .wardrobe-look, [data-drama-preview-src]') &&
      (focus.matches(':focus-visible') || !hovered?.closest('button, a, input, textarea, select'))) return focus
    return hovered
  }
  const blocked = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"], [role="menu"], [data-oxlyc-whiteboard-modal="true"]'))
    .some(element => element.getClientRects().length > 0)
  const consume = (event: KeyboardEvent) => { event.preventDefault(); event.stopImmediatePropagation() }

  function finish(): void {
    const previous = press
    press = null
    previous?.pan?.end()
  }

  function keyDown(event: KeyboardEvent): void {
    if (!isSpace(event)) {
      if (press) press.cancelled = true
      return
    }
    if (press) { press.cancelled ||= event.repeat; consume(event); return }
    if (event.repeat || event.defaultPrevented || modified(event) || blocked()) return
    // Keep keyboard activation on an opted-in floating control, even when
    // the pointer rests on a canvas node behind it.
    if (event.target instanceof window.HTMLElement && event.target.closest('[data-canvas-keyboard-lock]')) return
    const hovered = spaceTarget(event) ?? document.body
    if (hovered.closest('[inert]') || editingOwnsSpace(event, hovered)) return
    // A tap stops the current audition even over another node. Keep native
    // keyboard activation on focused controls outside the canvas.
    const node = hovered.closest('[data-node-id], [data-orb-node]')
    const focusedControl = event.target instanceof window.HTMLElement && !event.target.closest('[data-audio-node-drag]') &&
      event.target.closest('button, a[href], [role="button"], [role="tab"]')
    const activeAudio = !editable(event.target) ? playingCanvasAudio(document) : undefined
    let preview: Press['preview']
    let pan: Pan | undefined
    for (let element: Element | null = hovered; element; element = element.parentElement) {
      const resolve = previews.get(element as HTMLElement)
      const activate = !preview && resolve?.(hovered)
      if (resolve && activate) preview = { element: element as HTMLElement, resolve, activate, hovered }
      const candidate = canvases.get(element as HTMLElement)
      if (!candidate) continue
      const lock = hovered.closest('[data-canvas-pointer-lock="true"]')
      const locked = lock && element.contains(lock) && !lock.matches('.audio-waveform-track')
      // A node owns Space even when a previously clicked control retains focus.
      // Toolbar controls retain their native keyboard activation.
      if (locked || (!node && hovered.closest('button, a[href], [role="button"], [data-board-controls]'))) {
        if (!activeAudio || focusedControl) return
        break
      }
      pan = candidate
      break
    }
    const audio = pan || node || !focusedControl ? activeAudio : undefined
    if (!audio && !preview && (!pan || editable(event.target))) return
    press = { started: performance.now(), origin: pointer, cancelled: pointerButtons !== 0, preview, pan, audio }
    consume(event)
    // Space owns both key events. Let idle observers see the press without
    // forwarding the shortcut to other keyboard handlers.
    window.dispatchEvent(new window.Event(MEDIA_SPACE_START_EVENT))
    pan?.start()
  }

  function keyUp(event: KeyboardEvent): void {
    if (!isSpace(event) || !press) return
    const completed = press
    consume(event)
    finish()
    if (completed.cancelled || performance.now() - completed.started > MEDIA_SPACE_TAP_MS ||
      modified(event) || blocked()) return
    if (completed.audio) { completed.audio.pause(); return }
    const { preview } = completed
    const hovered = spaceTarget(event)
    if (preview && hovered && !editingOwnsSpace(event, hovered) && preview.element.isConnected && preview.element.contains(hovered) &&
      preview.element.contains(preview.hovered) && previews.get(preview.element) === preview.resolve) preview.activate()
  }

  function pointerMove(event: PointerEvent): void {
    pointerButtons = event.buttons
    pointer = { clientX: event.clientX, clientY: event.clientY }
    if (!press) return
    const origin = press.origin
    if (!origin || event.buttons || canvasDragExceededThreshold(origin.clientX, origin.clientY, event.clientX, event.clientY)) press.cancelled = true
  }
  function pointerButton(event: PointerEvent): void {
    pointerMove(event)
    if (press) press.cancelled = true
  }
  function pointerOut(event: PointerEvent): void {
    if (event.relatedTarget || !document.querySelector('dialog.drama-workspace[open]')) return
    pointer = null
    if (press) press.cancelled = true
  }
  function reset(): void { finish(); pointer = null; pointerButtons = 0 }
  function visibility(): void { if (document.hidden) reset() }

  function syncListeners(): void {
    const enabled = previews.size + canvases.size > 0
    if (listening === enabled) return
    listening = enabled
    if (enabled) {
      window.addEventListener('keydown', keyDown, true)
      window.addEventListener('keyup', keyUp, true)
      window.addEventListener('pointermove', pointerMove, true)
      window.addEventListener('pointerout', pointerOut, true)
      window.addEventListener('pointerdown', pointerButton, true)
      window.addEventListener('pointerup', pointerButton, true)
      window.addEventListener('pointercancel', reset, true)
      window.addEventListener('blur', reset)
      document.addEventListener('visibilitychange', visibility)
    } else {
      window.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('keyup', keyUp, true)
      window.removeEventListener('pointermove', pointerMove, true)
      window.removeEventListener('pointerout', pointerOut, true)
      window.removeEventListener('pointerdown', pointerButton, true)
      window.removeEventListener('pointerup', pointerButton, true)
      window.removeEventListener('pointercancel', reset, true)
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', visibility)
      reset()
    }
  }

  /** One owner for the entire key sequence: pan immediately, act only on a still,
   * short release. Capture also prevents focused media buttons from auto-clicking. */
  function registerMediaSpacePreview(element: HTMLElement, action: Preview): () => void {
    previews.set(element, action)
    syncListeners()
    return () => {
      if (previews.get(element) !== action) return
      previews.delete(element)
      if (press?.preview?.element === element) press.preview = undefined
      syncListeners()
    }
  }

  function registerCanvasSpacePan(element: HTMLElement, pan: Pan): () => void {
    canvases.set(element, pan)
    syncListeners()
    return () => {
      if (canvases.get(element) !== pan) return
      canvases.delete(element)
      if (press?.pan === pan) { press.cancelled = true; press.pan = undefined; pan.end() }
      syncListeners()
    }
  }
  return { registerMediaSpacePreview, registerCanvasSpacePan }
}

const gesturesByDocument = new WeakMap<Document, ReturnType<typeof createGestures>>()

function gesturesFor(element: HTMLElement) {
  const doc = element.ownerDocument
  let gestures = gesturesByDocument.get(doc)
  if (!gestures) {
    gestures = createGestures(doc)
    gesturesByDocument.set(doc, gestures)
  }
  return gestures
}

export function registerMediaSpacePreview(element: HTMLElement, action: Preview) {
  return gesturesFor(element).registerMediaSpacePreview(element, action)
}

export function registerCanvasSpacePan(element: HTMLElement, pan: Pan) {
  return gesturesFor(element).registerCanvasSpacePan(element, pan)
}
