export type MeteorDepth = 'far' | 'middle'

export function meteorDelay(depth: MeteorDepth, random = Math.random): number {
  return depth === 'far' ? 20000 + random() * 25000 : 45000 + random() * 45000
}

/** Small compositor-animated streaks; no full-screen buffer or frame loop. */
export function startCanvasMeteors(host: HTMLElement, random = Math.random): () => void {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const active = new Map<HTMLElement, Animation>()
  let disposed = false
  let introductory = true
  const allowed = () => !disposed && !document.hidden && !motion.matches
  const clear = () => {
    timers.forEach(clearTimeout)
    timers.clear()
    active.forEach((animation, element) => { animation.cancel(); element.remove() })
    active.clear()
  }
  const schedule = (depth: MeteorDepth, initial = false) => {
    if (!allowed()) return
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!allowed()) return
      const width = host.clientWidth, height = host.clientHeight
      if (width > 0 && height > 0 && active.size < 2) {
        const streak = document.createElement('span')
        const far = depth === 'far'
        const length = Math.min(width * .18, far ? 90 : 150)
        const angle = 22 + random() * 22
        const travel = Math.min(width * .35, far ? 210 : 390)
        const dx = travel * Math.cos(angle * Math.PI / 180)
        const dy = travel * Math.sin(angle * Math.PI / 180)
        Object.assign(streak.style, {
          position: 'absolute', left: `${width * (.05 + random() * .55)}px`,
          top: `${height * (.08 + random() * .5)}px`,
          width: `${length}px`, height: far ? '1.5px' : '2px', borderRadius: '100%',
          background: 'linear-gradient(90deg, transparent, rgba(163,194,220,.25) 45%, rgba(223,239,250,.9))',
          pointerEvents: 'none', opacity: '0', transformOrigin: 'right center',
        })
        host.appendChild(streak)
        if (typeof streak.animate === 'function') {
          const transform = (progress: number) => `translate(${dx * progress}px, ${dy * progress}px) rotate(${angle}deg)`
          const brightness = far ? .6 : .8
          const animation = streak.animate([
            { transform: transform(0), opacity: 0, offset: 0 },
            { transform: transform(.18), opacity: brightness, offset: .18 },
            { transform: transform(.7), opacity: brightness * .8, offset: .7 },
            { transform: transform(1), opacity: 0, offset: 1 },
          ], { duration: (far ? 1800 : 2300) + random() * 700, easing: 'linear' })
          active.set(streak, animation)
          animation.onfinish = () => { active.delete(streak); streak.remove() }
        } else streak.remove()
      }
      schedule(depth)
    }, initial ? 3000 + random() * 3000 : meteorDelay(depth, random))
    timers.add(timer)
  }
  const refresh = () => {
    clear()
    if (allowed()) { schedule('far', introductory); schedule('middle'); introductory = false }
  }
  document.addEventListener('visibilitychange', refresh)
  motion.addEventListener('change', refresh)
  refresh()
  return () => {
    disposed = true
    clear()
    document.removeEventListener('visibilitychange', refresh)
    motion.removeEventListener('change', refresh)
  }
}
