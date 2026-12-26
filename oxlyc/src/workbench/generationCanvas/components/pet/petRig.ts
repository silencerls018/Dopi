import { readSceneFocus } from '../illustrated/sceneFocus'
import { faceTexture, tracksGaze } from './petEyes'
import { createPetMotion, type PetAttention, type PetMotion, type PetRigInput } from './petMotion'
import { drawSkin, GRID, skin, type Drawing } from './petSkin'
import { CELL, MAX_DETAIL, watchPetResolution } from './petResolution'
import { workCell, type WorkDrawing } from './petWorkAtlas'
import type { PetPose } from './PetSprite'

type Cell = (pose: PetPose) => readonly [string, number, number, readonly [number, number]]

// Choreographed beats with props/held thumbnails keep their exact registration.
// Only the main actor uses this renderer, never menu icons or chat portraits.
const rigged = new Set<PetPose>(['idle', 'wave', 'wink', 'blink', 'think', 'cheer', 'tease', 'flower',
  'land', 'carry', 'flail', 'pinch', 'squish', 'pout', 'giggle'])

function drawingAt(pose: PetPose, motion: PetMotion): Drawing {
  if (motion.release) return 'pinch'
  if (motion.dizzy) return motion.side ? 'pinch' : 'carry'
  if (pose !== 'squish') return pose
  const phase = motion.age % 2.2
  if (phase < .62 || phase > 2) return 'squish'
  return phase < 1.09 ? 'pucker' : phase < 1.53 ? 'surprise' : 'pinch'
}


export function createPetRig(canvas: HTMLCanvasElement, input: PetRigInput, cell: Cell) {
  const actor = canvas.closest<HTMLElement>('[data-canvas-pet]')
  const layer = actor?.closest<HTMLElement>('[data-pet-layer]')
  const host = layer?.closest<HTMLElement>('.workbench-generation__canvas')
  if (!actor || !layer || !host) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const abort = new AbortController()
  const { signal } = abort
  const move = createPetMotion()
  const pictures = new Map<string, HTMLImageElement>()
  const textures = new Map<string, ReturnType<typeof faceTexture>>()
  let work: WorkDrawing | undefined
  const grid = new Float32Array((GRID + 1) ** 2 * 2)
  const world: PetAttention = {}
  let ctx: CanvasRenderingContext2D | null = null
  let frame: ImageData | undefined
  let still: ImageData | undefined
  let current: PetPose | undefined, timer = 0, nextFocus = 0, nextPaint = 0
  let failed = false, slow = 0, focused = document.hasFocus()

  let ceiling = MAX_DETAIL, recoverAt = 0
  let fastDrag = false, dragCost = 0
  const resolution = watchPetResolution(actor, signal, sync)

  function stop(fallback: boolean) {
    cancelAnimationFrame(timer)
    nextPaint = 0
    timer = 0
    if (fallback) canvas.dataset.petRig = ''
  }

  function active() {
    return current && focused && !reduced.matches && !document.hidden && !failed &&
      !layer!.hidden && !layer!.inert && !signal.aborted
  }

  function prepare(size: number) {
    if (canvas.width === size && canvas.height === size) return
    canvas.width = canvas.height = size
    frame = undefined
    textures.clear()
  }

  function drawCell(sheet: HTMLImageElement, width: number, x: number, y: number) {
    still = undefined
    const scale = sheet.naturalWidth / width
    const size = canvas.width
    ctx!.imageSmoothingQuality = 'high'
    ctx!.clearRect(0, 0, size, size)
    ctx!.drawImage(sheet, x * scale, y * scale, CELL * scale, CELL * scale, 0, 0, size, size)
  }

  function texture(pose: Drawing) {
    const cached = textures.get(pose)
    if (cached) return cached
    const lower = pose === 'pucker' || pose === 'surprise'
    const [url, width, , [left, top]] = cell(pose === 'pucker' ? 'pinch' : pose === 'surprise' ? 'squish' : pose)
    let sheet = pictures.get(url)
    if (!sheet) {
      sheet = new Image()
      pictures.set(url, sheet)
      sheet.src = url
      if (!sheet.complete) sheet.addEventListener('load', sync, { once: true, signal })
    }
    if (!sheet.complete || !sheet.naturalWidth) return
    drawCell(sheet, width, left, lower ? 311 : top)
    const pixels = ctx!.getImageData(0, 0, canvas.width, canvas.height).data
    const face = faceTexture(pose, pixels, canvas.width)
    if (textures.size >= 4) textures.delete(textures.keys().next().value!)
    textures.set(pose, face)
    return face
  }

  function releasePivot() {
    if (!canvas.style.transform) return
    canvas.style.removeProperty('transform')
    canvas.style.removeProperty('transform-origin')
  }

  function aim(now: number) {
    world.scene = actor!.dataset.petScene
    world.guest = actor!.dataset.petGuest
    if (world.scene !== 'neonHarbor' || current !== 'idle' || (input.look && now - input.look.at < 2600)) {
      world.shuttle = undefined
    } else if (now >= nextFocus) {
      nextFocus = now + 125
      const ship = readSceneFocus(host!)
      if (ship) {
        const box = actor!.getBoundingClientRect()
        world.shuttle = { x: ship.x - box.left - box.width * .5, y: ship.y - box.top - box.height * .4 }
      } else world.shuttle = undefined
    }
  }

  function paint() {
    if (reduced.matches) { stop(true); return }
    if (!active() || !current) return
    const now = performance.now()
    if (!ctx) {
      ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) { failed = true; return }
    }
    if (work) {
      // Each costume has different hands, expressions and props. Draw the
      // actual cell once per beat or resize. Separate accents supply motion.
      releasePivot()
      prepare(resolution())
      const [, width, , [x, y]] = workCell(work)
      drawCell(work.image, width, x, y)
      delete canvas.dataset.petDrawing
      canvas.dataset.petRig = 'ready'
      return
    }
    aim(now)
    const motion = move(now, current, input, world)
    const drawing = drawingAt(current, motion)
    const large = drawing === 'pinch' || drawing === 'squish' || drawing === 'pucker' || drawing === 'surprise'
    const size = resolution(large ? ceiling : Math.min(CELL, ceiling))
    prepare(size)
    const face = texture(drawing)
    if (!face) {
      stop(true)
      // The CSS fallback stays visible during decode or if a sheet fails.
      if (drawing !== current) schedule(now, 64)
      return
    }
    const pixels = face.sample(motion)
    if ((large && (motion.held || motion.release)) || (drawing === 'wave' && motion.age < 1.25)) {
      still = undefined
      frame ??= ctx.createImageData(size, size)
      skin(grid, drawing, motion, size)
      drawSkin(grid, pixels, frame.data, size)
      ctx.putImageData(frame, 0, 0)
    } else if (still?.data === pixels && face.bounds) {
      // A cached, unwarped pose changes only under the eye mask.
      ctx.putImageData(still, 0, 0, ...face.bounds)
    } else {
      still = new ImageData(pixels, size)
      ctx.putImageData(still, 0, 0)
    }
    if (canvas.dataset.petDrawing !== drawing) canvas.dataset.petDrawing = drawing
    if (motion.held || motion.release) {
      const rotate = motion.swing * 20
      canvas.style.transformOrigin = motion.release ? '50% 44%' : motion.side ? '28% 44%' : '50% 12%'
      canvas.style.transform = (motion.release && motion.side === 1 ? 'scaleX(-1) ' : '') + 'rotate(' + rotate + 'deg)'
    } else releasePivot()
    if (canvas.dataset.petRig !== 'ready') canvas.dataset.petRig = 'ready'
    if (!motion.held && !motion.release && !tracksGaze(drawing)) return
    // Shed oversampling first. Even on a busy board keep the normal cell
    // sharp at 3x, and budget fewer redraws instead of stretching pixels.
    const cost = performance.now() - now
    slow = cost > 8 ? Math.min(6, slow + 1) : Math.max(0, slow - 1)
    if (slow >= 6 && size > CELL) {
      slow = 0
      ceiling = Math.max(CELL, size - GRID)
      recoverAt = now + 4000
    } else if (ceiling < MAX_DETAIL && now >= recoverAt && cost < 5) {
      ceiling += GRID
      recoverAt = now + 1500
    }
    const quick = motion.held || motion.release || current === 'land' ||
      current === 'wave' || world.guest || (input.look && now - input.look.at < 500)
    // Use separate entry and exit thresholds so a drag near the budget
    // doesn't alternate between 16 and 33 ms on successive frames.
    if (motion.held) {
      dragCost = dragCost ? dragCost * .8 + cost * .2 : cost
      fastDrag = dragCost < (fastDrag ? 5 : 3.5)
    } else {
      dragCost = 0
      fastDrag = false
    }
    const interval = fastDrag ? 16 : quick ? 33 : 50
    schedule(now, slow >= 3 ? Math.min(150, Math.max(66, cost * 5)) : interval)
  }

  function schedule(now: number, interval: number) {
    nextPaint = now + interval
    timer = requestAnimationFrame(onFrame)
  }
  function onFrame() {
    if (performance.now() + 2 < nextPaint) timer = requestAnimationFrame(onFrame)
    else tick()
  }

  function tick() {
    try { paint() } catch (error) {
      // File-origin readback restrictions or a lost canvas must not hide
      // the assistant. Leave her existing CSS pose and hit box in place.
      failed = true
      stop(true)
      console.warn('[canvas:pet] Illustration fallback', error)
    }
  }
  function sync() {
    stop(reduced.matches || !current)
    if (active()) tick()
  }
  const observer = new MutationObserver(sync)
  observer.observe(layer, { attributeFilter: ['hidden', 'inert'] })
  document.addEventListener('visibilitychange', sync, { signal })
  window.addEventListener('focus', () => { focused = true; sync() }, { signal })
  window.addEventListener('blur', () => { focused = false; sync() }, { signal })
  reduced.addEventListener('change', sync, { signal })
  canvas.addEventListener('contextlost', () => { failed = true; stop(true) }, { signal })
  canvas.addEventListener('contextrestored', () => {
    failed = false
    ctx = null
    textures.clear()
    sync()
  }, { signal })
  return {
    set(pose: PetPose, next?: WorkDrawing) {
      work = next
      current = work || rigged.has(pose) ? pose : undefined
      stop(true)
      if (active()) tick()
    },
    destroy() {
      abort.abort()
      observer.disconnect()
      stop(true)
    },
  }
}
