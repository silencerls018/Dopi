import { readSceneFocus } from '../illustrated/sceneFocus'
import { faceTexture } from './petEyes'
import { createPetMotion, type PetAttention, type PetMotion, type PetRigInput } from './petMotion'
import { drawSkin, GRID, RIG_SIZE, skin, type Drawing } from './petSkin'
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
  const workPixels = new Map<string, Uint8ClampedArray>()
  let work: WorkDrawing | undefined
  const grid = new Float32Array((GRID + 1) ** 2 * 2)
  const world: PetAttention = {}
  let ctx: CanvasRenderingContext2D | null = null
  let frame: ImageData
  let current: PetPose | undefined, timer = 0, nextFocus = 0
  let failed = false, slow = 0, focused = document.hasFocus()

  function stop(fallback: boolean) {
    window.clearTimeout(timer)
    timer = 0
    if (fallback) canvas.dataset.petRig = ''
  }

  function active() {
    return current && focused && !reduced.matches && !document.hidden && !failed &&
      !layer!.hidden && !layer!.inert && !signal.aborted
  }

  function crop(sheet: HTMLImageElement, width: number, x: number, y: number) {
    const scale = sheet.naturalWidth / width
    ctx!.clearRect(0, 0, RIG_SIZE, RIG_SIZE)
    ctx!.drawImage(sheet, x * scale, y * scale, 308 * scale, 308 * scale, 0, 0, RIG_SIZE, RIG_SIZE)
    return ctx!.getImageData(0, 0, RIG_SIZE, RIG_SIZE).data
  }
  function workTexture(look: WorkDrawing) {
    const key = look.action
    let pixels = workPixels.get(key)
    if (!pixels) {
      const [, width, , [x, y]] = workCell(look)
      pixels = crop(look.image, width, x, y)
      workPixels.set(key, pixels)
    }
    return pixels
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
    // Reuse one small readback surface for both the initial crop and the
    // final frame. Every crop is cached for this pet's lifetime only.
    const y = lower ? 311 : top
    const face = faceTexture(pose, crop(sheet, width, left, y))
    textures.set(pose, face)
    return face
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
      ctx.imageSmoothingQuality = 'high'
      frame = ctx.createImageData(RIG_SIZE, RIG_SIZE)
    }
    aim(now)
    const motion = move(now, current, input, world)
    const drawing = drawingAt(current, motion)
    // Work illustrations have their own eyes and props.
    // Never apply the idle portrait's iris cutouts to a book or camera.
    const pixels = work ? workTexture(work) : texture(drawing)?.(motion)
    if (!pixels) {
      stop(true)
      // The CSS fallback stays visible during decode or if a sheet fails.
      if (drawing !== current) timer = window.setTimeout(tick, 64)
      return
    }
    skin(grid, drawing, motion, work?.action)
    drawSkin(grid, pixels, frame.data)
    ctx.putImageData(frame, 0, 0)
    if (motion.held || motion.release) {
      const rotate = motion.swing * 20 + Math.sin(motion.t * 5) * 3
      canvas.style.transformOrigin = motion.release ? '50% 44%' : motion.side ? '28% 44%' : '50% 12%'
      canvas.style.transform = (motion.release && motion.side === 1 ? 'scaleX(-1) ' : '') + 'rotate(' + rotate + 'deg)'
    } else if (canvas.style.transform) {
      canvas.style.removeProperty('transform')
      canvas.style.removeProperty('transform-origin')
    }
    if (canvas.dataset.petRig !== 'ready') canvas.dataset.petRig = 'ready'
    // Give the editor priority. Reduce sampling when the CPU is busy,
    // and yield completely on machines that cannot sustain a small rig.
    const cost = performance.now() - now
    slow = cost > 8 ? slow + 1 : Math.max(0, slow - 1)
    if (slow >= 6) { failed = true; stop(true); return }
    const quick = motion.held || motion.release || current === 'land' ||
      current === 'wave' || world.guest || (input.look && now - input.look.at < 500)
    timer = window.setTimeout(tick, Math.max(1, (slow ? 106 : quick ? 33 : 66) - cost))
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
  return {
    set(pose: PetPose, next?: WorkDrawing) {
      if (next?.outfit !== work?.outfit) workPixels.clear()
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
