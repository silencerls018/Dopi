import type { PetPoint } from './petPaths'
import { at, distance } from './petStage'
import { toyFlight, type ToySample } from './petToyMotion'
import { puppyStride } from './puppyGames'

export type Pace = 'walk' | 'run' | 'fetch'

// Bind the moving hitbox to the same animation as the illustration. A pat
// interrupts a stride at the current eased location, without a layout read.
export function puppyMotion(button: HTMLElement, ball: HTMLElement, still: boolean) {
  let feet: PetPoint = { x: 0, y: 0 }
  let step: { to: PetPoint; motion: Animation; arc?: PetPoint[] } | undefined
  let flight: Animation | undefined
  const place = (where: PetPoint) => {
    feet = where
    button.style.transform = at(where)
  }
  function stopBall() {
    flight?.cancel()
    flight = undefined
    ball.hidden = true
  }
  function stop() {
    stopBall()
    if (!step) return
    const { motion, to } = step
    const t = motion.effect?.getComputedTiming().progress ?? 0
    place(step.arc?.[Math.round(t * (step.arc.length - 1))] ??
      { x: feet.x + (to.x - feet.x) * t, y: feet.y + (to.y - feet.y) * t })
    motion.onfinish = null
    motion.cancel()
    step = undefined
  }
  function stride(to: PetPoint, pace: Pace | 'jump', arrived: () => void, timeScale = 1) {
    if (still || distance(feet, to) < 2) { place(to); arrived(); return }
    const motion = button.animate([{ transform: at(feet) }, { transform: at(to) }], {
      duration: puppyStride(feet, to, pace) * timeScale, easing: 'cubic-bezier(.22,.12,.75,.92)', fill: 'forwards',
    })
    finishAt(motion, to, arrived)
  }
  function finishAt(motion: Animation, to: PetPoint, arrived: () => void, arc?: PetPoint[]) {
    step = { to, motion, arc }
    motion.onfinish = () => {
      if (step?.motion !== motion) return
      place(to)
      motion.cancel()
      step = undefined
      arrived()
    }
  }
  function launch(arc: PetPoint[], landed: () => void) {
    const to = arc[arc.length - 1]
    if (still) { place(to); landed(); return }
    const spin = to.x < feet.x ? -360 : 360
    const duration = Math.min(1180, 590 + distance(feet, to) * 1.7)
    const motion = button.animate(arc.map((p, i) => {
      const t = i / (arc.length - 1)
      const scale = 1 - .16 * Math.sin(Math.PI * t)
      return { offset: t, transform: at(p) + ' rotate(' + (spin * t) + 'deg) scale(' + scale + ')' }
    }), { duration, fill: 'forwards' })
    finishAt(motion, to, landed, arc)
  }
  function toss(samples: ToySample[], duration: number, left: boolean) {
    stopBall()
    ball.hidden = false
    ball.style.transform = at(samples[samples.length - 1])
    if (still) return
    flight = ball.animate(samples.map(p => ({
      offset: p.offset,
      transform: at(p) + ' rotate(' + (left ? -p.angle : p.angle) + 'deg) scale(' + (1 / p.squash) + ',' + p.squash + ')',
    })), { duration, fill: 'forwards' })
  }
  // Stay inside the dog's existing clearance, even on a crowded board.
  function bounce(left: boolean, ms: number) {
    const sign = left ? -1 : 1
    const from = { x: feet.x + sign * 37, y: feet.y - 8 }
    toss(toyFlight('ball', from, { ...from, x: feet.x + sign * 32 }, ms), ms, left)
  }
  return { get feet() { return feet }, get target() { return step?.to }, place, stride, launch, stop, toss, bounce, stopBall }
}
