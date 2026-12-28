import sheet from '../../../../assets/canvas-pet/shoelace.webp'
import type { PetFrame } from './petFrames'
import type { PetPoint } from './petPaths'
import type { Garden } from './petStage'
import { readPetSqueak } from './petPreference'

export { sheet as shoeSheet }
export type ShoePose = 'startled' | 'squeal' | 'please' | 'huff'
export type ShoeFrame = { pose: ShoePose; returnFrom?: number }
type Field = Pick<Garden, 'width' | 'height' | 'size'>

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))

// Normalised coordinates in the unrotated hit box. Keep side margins and
// the hem available for a normal lift, even on a very large portrait.
export function shoeAt(x: number, y: number) {
  return y >= .825 && y <= 1 && Math.abs(x - .5) <= .17 ? (x < .5 ? -1 : 1) : 0
}

export function shoePosition(field: Field, cursor: PetPoint, side: number, degrees: number) {
  const { size, width, height } = field
  const a = degrees * Math.PI / 180
  const x = side * .065, y = .435
  return {
    x: clamp(cursor.x - size * (x * Math.cos(a) - y * Math.sin(a)), size / 2, width - size / 2),
    y: clamp(cursor.y + size * (.5 - x * Math.sin(a) - y * Math.cos(a)), size, height - 4),
  }
}

// Dragging is transient, so the caption follows the same cached viewport as
// the actor. No per-frame layout reads, canvas queries or React updates.
export function carryCaption(actor: HTMLElement, field: Field, feet: PetPoint) {
  const x = clamp(feet.x - 83, 6, field.width - 172)
  const top = feet.y - field.size
  const y = top >= 70 ? top - 66 : feet.y + 66 < field.height ? feet.y + 5 : top + 2
  actor.style.setProperty('--carry-x', x - feet.x + field.size / 2 + 'px')
  actor.style.setProperty('--carry-y', y - top + 'px')
}

let ready: Promise<boolean> | undefined
export function prepareShoes() {
  if (!ready) {
    const image = new Image()
    image.src = sheet
    ready = image.decode().then(() => true, () => { ready = undefined; return false })
  }
  return ready
}

let lastChirp = -Infinity
function chirp() {
  if (!readPetSqueak() || document.hidden || !document.hasFocus() || performance.now() - lastChirp < 3500) return
  lastChirp = performance.now()
  const sound = new Audio(new URL('../../../../assets/canvas-pet/squeak.ogg', import.meta.url).href)
  sound.volume = .32
  void sound.play().catch(() => { /* The visual cue always works without audio. */ })
  return sound
}

type Stage = {
  actor: HTMLButtonElement
  readonly field: Garden
  signal: AbortSignal
  show: (frame: PetFrame) => void
  place: (feet: PetPoint) => void
  motion: MediaQueryList
  layer: HTMLElement
}
const cries = [
  ['哇哇！天花板跑下面啦！', 'Waa! The ceiling fell!'],
  ['哇！导演，镜头反啦！', 'Waa! Flip the camera!'],
  ['哇哇！抓错这头啦！', 'Waa! Wrong end!'],
] as const

// A bounded pendulum. Only the painted sprite rotates. The button, captions
// and drop tests stay upright. The clock sleeps as soon as the swing settles.
export function liftByShoe(stage: Stage, side: number, start: PetPoint) {
  const { actor, motion, layer } = stage
  let pointer = start, angle = 0, sway = 0, speed = 0
  let began = 0, last = 0, lastMove = 0, frame = 0
  let closed = false, asked = false, startledAgain = false
  let pose: ShoePose | undefined
  let sound: HTMLAudioElement | undefined
  const cry = cries[Math.floor(Math.random() * cries.length)]
  const direction = start.x > stage.field.width / 2 ? -1 : 1
  function express(next: ShoePose) {
    if (pose === next) return
    pose = next
    const memoryLine = next === 'please' ? ['可以把世界转回来吗？', 'Can we turn the world back?'] as const
      : startledAgain ? ['慢一点，我的发夹！', 'Easy! My hairpin!'] as const : cry
    stage.show({ pose: 'carry', line: 'carry', shoe: { pose: next }, memoryLine: [...memoryLine], bubble: { x: 0, y: 0 } })
  }
  function position() {
    const feet = shoePosition(stage.field, pointer, side, angle)
    actor.style.setProperty('--shoe-turn', angle + 'deg')
    carryCaption(actor, stage.field, feet)
    stage.place(feet)
  }
  function tick(now: number) {
    frame = 0
    if (closed) return
    const age = Math.max(0, now - began)
    const dt = clamp((now - last) / 1000, 0, .04)
    last = now
    const still = motion.matches
    const light = !!layer.dataset.lightweight
    const t = Math.min(1, age / 390)
    speed += (-98 * sway - 9 * speed) * dt
    sway = clamp(sway + speed * dt, -16, 16)
    if (still || light) sway = speed = 0
    if (!asked && age > 1250 && now - lastMove >= 400) asked = true
    const quiet = Math.abs(sway) < .08 && Math.abs(speed) < .8
    if (quiet) sway = speed = 0
    const flip = light || t === 1 ? 180 : 180 * t * t * (3 - 2 * t) + 9 * Math.sin(Math.PI * t)
    angle = still ? 0 : flip * direction + sway
    if (asked && !startledAgain && Math.abs(sway) >= 9) startledAgain = true
    express(still ? 'startled' : t < .44 && !light ? 'startled'
      : asked && (!startledAgain || now - lastMove > 700) ? 'please' : 'squeal')
    position()
    if (!quiet || age < 1300 || now - lastMove <= 720) frame = requestAnimationFrame(tick)
  }
  void prepareShoes().then(ok => {
    if (closed || !ok) return
    began = last = lastMove = performance.now()
    tick(began)
    sound = chirp()
  })
  function finish() {
    closed = true
    cancelAnimationFrame(frame)
    if (frame && pose && !stage.signal.aborted) position()
    stage.signal.removeEventListener('abort', finish)
    actor.style.removeProperty('--shoe-turn')
    sound?.pause()
    return pose ? angle : undefined
  }
  stage.signal.addEventListener('abort', finish, { once: true })
  return {
    move(point: PetPoint) {
      const dx = point.x - pointer.x
      pointer = point
      if (!pose) return false
      if (Math.abs(dx) > .1) speed = clamp(speed + dx * 5, -250, 250)
      lastMove = performance.now()
      // Coalesce high-frequency mouse events. finish() flushes the last
      // sample if the user drops before the next paint.
      if (!frame) frame = requestAnimationFrame(tick)
      return true
    },
    finish,
  }
}
