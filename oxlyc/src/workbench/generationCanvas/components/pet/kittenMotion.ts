import type { PetPoint } from './petPaths'
import { at, distance } from './petStage'

export type KittenPose = 'jump' | 'rest' | 'startled' | 'cuddle'
export type KittenTrick = 'sleep' | 'knead' | 'slide' | 'purr' | 'swat' | 'yarn' | 'butterfly' | 'fish' | 'stretch' | 'startle' | 'land' | 'rub' | 'leap' | 'balance' | 'peek'

const movement: Partial<Record<KittenTrick, [number, string[]]>> = {
  land: [440, ['scale(.95,1.08)', 'scale(1.1,.8)', 'scale(.98,1.04)', 'none']],
  stretch: [3100, ['none', 'scale(1.06,.91)', 'scale(1.13,.82) skewX(9deg)', 'scale(.98,1.09)', 'none']],
  startle: [680, ['none', 'translateY(-12px) rotate(7deg)', 'translateY(-8px)', 'scale(1.1,.87)', 'none']],
  rub: [2600, ['none', 'translateX(-7px) rotate(-12deg)', 'translateX(-2px) rotate(3deg)', 'translateX(-8px) rotate(-9deg)', 'none']],
  peek: [2100, ['none', 'translateX(-4px) rotate(-9deg)', 'translateX(-7px) rotate(-10deg)', 'none']],
  balance: [2500, ['none', 'rotate(-7deg)', 'rotate(4deg)', 'rotate(-2deg)', 'none']],
}

const steps = (render: (t: number) => Keyframe) =>
  Array.from({ length: 25 }, (_, i) => render(i / 24))

// The outer transform is always the support point: belly, ground or claw.
// The body can rotate independently around it while the wire is moving.
export function kittenMotion(root: HTMLElement) {
  const cat = root.querySelector<HTMLElement>('[data-kitten]')!
  const body = root.querySelector<HTMLElement>('.kitten-body')!
  const mark = root.querySelector<SVGSVGElement>('.kitten-scratch')!
  const animations = new Set<Animation>()
  let feet: PetPoint | undefined
  let job: Animation | undefined
  let follow = 0
  function animate(el: Element, frames: Keyframe[], duration: number, easing = 'linear', delay = 0) {
    const animation = el.animate(frames, { duration, easing, delay })
    animations.add(animation)
    animation.oncancel = animation.onfinish = () => animations.delete(animation)
    return animation
  }
  function clear() {
    cancelAnimationFrame(follow)
    animations.forEach(a => a.cancel())
    animations.clear()
    mark.removeAttribute('data-visible')
    delete cat.dataset.source
    delete cat.dataset.game
  }
  function set(point: PetPoint, angle = 0) {
    feet = point
    cat.style.transform = at(point) + (angle ? ' rotate(' + angle + 'deg)' : '')
  }
  function pose(value: KittenPose, trick?: KittenTrick, right?: boolean) {
    job?.cancel()
    cat.hidden = false
    cat.dataset.pose = value
    if (trick) cat.dataset.trick = trick
    else delete cat.dataset.trick
    if (right !== undefined) cat.toggleAttribute('data-right', right)
    const motion = trick && movement[trick]
    if (motion) job = animate(body, motion[1].map(transform => ({ transform })), motion[0], 'ease-in-out')
  }
  function leap(to: PetPoint, held?: 'into' | 'out') {
    cancelAnimationFrame(follow)
    const from = feet
    set(to)
    if (!from || distance(from, to) < 9) return 0
    const d = distance(from, to)
    const duration = Math.min(1060, 330 + d * .62)
    const altitude = Math.min(32 + d * .145, Math.max(0, Math.min(from.y, to.y) - 49), 125)
    pose('jump', 'leap', from.x < to.x)
    animate(cat, steps(t => {
      const x = from.x + (to.x - from.x) * t
      const y = from.y + (to.y - from.y) * t - 4 * altitude * t * (1 - t)
      const slope = (to.y - from.y - 4 * altitude * (1 - 2 * t)) / Math.max(85, Math.abs(to.x - from.x))
      const pitch = Math.atan(slope) * (to.x < from.x ? -1 : 1)
      const scale = held === 'into' ? 1 - .32 * t : held === 'out' ? .68 + .32 * t : 1
      return { transform: at({ x, y }) + ` rotate(${pitch * .65}rad) scale(${scale})` }
    }), duration)
    return duration
  }
  function scratch(start: PetPoint & { bottom: number }, right: boolean) {
    const height = start.bottom - start.y
    const duration = Math.max(1550, Math.min(3200, 1190 + height * 2.65))
    mark.style.left = start.x - 9 + 'px'
    mark.style.top = start.y + 'px'
    mark.style.height = height + 'px'
    mark.setAttribute('data-visible', '')
    // Transform and SVG clips can run on separate clocks under load.
    // Reveal the groove and position the paw in one paint, without reads.
    animate(mark, [{ opacity: 1 }, { opacity: 0 }], 1500, 'ease-in', duration + 660)
    pose('jump', 'slide', right)
    const started = performance.now()
    const draw = (time: number) => {
      const u = Math.max(0, Math.min(1, (time - started) / duration))
      const t = u * (.08 + .92 * u)
      const s = 1 - t
      set({ x: start.x - 9 * s * s * t + 15 * s * t * t, y: start.y + t * height })
      mark.style.clipPath = `inset(-3px -5px ${s * height - 1}px)`
      if (u < 1) follow = requestAnimationFrame(draw)
    }
    draw(started)
    job = animate(body, [51, 82, 68, 80, 73, 86].map(a => ({
      transform: 'translate(36px,20px) rotate(' + a + 'deg)',
    })), duration, 'ease-in-out')
    return duration + 75
  }
  return {
    cat, set, clear, pose, leap, scratch,
    get feet() { return feet },
    forget() { feet = undefined; cat.hidden = true },
    cleanMark() { mark.removeAttribute('data-visible') },
    ride(point: PetPoint, angle: number, update?: () => PetPoint) {
      set(point, angle)
      if (!update) return
      const move = () => {
        set(update(), angle)
        follow = requestAnimationFrame(move)
      }
      follow = requestAnimationFrame(move)
    },
  }
}
export type KittenMotion = ReturnType<typeof kittenMotion>
