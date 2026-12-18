import { memo, useId, useLayoutEffect, useRef } from 'react'
import { canvasThemeMotion } from '../canvasThemePreference'
import { useFlowPaused } from '../useFlowPaused'

// Fixed paths keep the silk in the same space as the toolbar. Only the small
// highlight moves. No animation frames or canvas paints run in React.
const strands = Array.from({ length: 10 }, (_, i) => i / 9)

const Ribbon = memo(function Ribbon() {
  const id = useId()
  return <svg className="category-flow__ribbon" viewBox="0 0 500 80" preserveAspectRatio="none" fill="none">
    <defs>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="500">
        <stop stopColor="var(--flow-aqua)" stopOpacity="0" />
        <stop offset=".1" stopColor="var(--flow-aqua)" />
        <stop offset=".52" stopColor="var(--flow-iris)" />
        <stop offset=".91" stopColor="var(--flow-rose)" />
        <stop offset="1" stopColor="var(--flow-rose)" stopOpacity="0" />
      </linearGradient>
      <linearGradient id={id + '-plate'} x2="0" y2="1">
        <stop stopColor="var(--flow-panel)" />
        <stop offset="1" stopColor="var(--flow-deep)" />
      </linearGradient>
    </defs>
    <path fill={`url(#${id}-plate)`} fillOpacity=".94"
      d="M13 42 C10 5 64 4 143 7 Q230 11 305 7 C409 2 488 0 487 34 C489 67 445 72 344 67 C221 60 203 74 87 69 Q14 69 13 42Z" />
    <g stroke={`url(#${id})`} strokeWidth=".75">
      {strands.map(s => <path key={s} opacity={s === 0 ? .78 : .23}
        d={`M0 42 C17 ${1 + 13*s} 80 ${-2 + 13*s} 198 ${8 + 2*s} S461 ${-9 + 21*s} 500 35
        M0 37 C37 ${83 - s*12} 98 ${52 + 22*s} 188 ${65 + 4*s} S287 ${75 - 20*s} 365 ${68 - 4*s} Q472 ${62 + 18*s} 500 36`} />)}
      <path className="category-flow__glide" strokeWidth="1.25" strokeLinecap="round" pathLength="100"
        strokeDasharray="9 91" d="M0 37C37 79 98 60 188 66S287 68 365 67Q472 68 500 36" />
    </g>
  </svg>
})

function Current() {
  const id = useId()
  return <svg viewBox="0 0 118 80" width="118" height="80" fill="none">
    <defs>
      <linearGradient id={id}>
        <stop stopColor="var(--flow-aqua)" stopOpacity="0" />
        <stop offset=".35" stopColor="var(--flow-aqua)" />
        <stop offset=".66" stopColor="var(--flow-iris)" />
        <stop offset="1" stopColor="var(--flow-iris)" stopOpacity="0" />
      </linearGradient>
    </defs>
    <g transform="rotate(-24 59 26)" strokeWidth=".7" stroke={`url(#${id})`}>
      {strands.map(s => <ellipse key={s} cx="59" cy="26" rx={19 + 9*s} ry={15 + 4*s}
        strokeOpacity={s === 0 ? 1 : .36} transform={`rotate(${s*14} 59 26)`} />)}
      <ellipse className="category-flow__orbit" cx="59" cy="26" rx="23" ry="17" pathLength="100"
        stroke="var(--flow-aqua)" strokeDasharray="14 30 9 47" strokeOpacity=".85" strokeLinecap="round" />
    </g>
    <g stroke={`url(#${id})`} strokeWidth=".75">
      {strands.map(s => <path key={s} opacity={.23 + s*.23}
        d={`M0 65 C31 ${58+16*s} 45 ${79-15*s} 60 69 S93 ${72-18*s} 118 66`} />)}
    </g>
    <ellipse className="category-flow__pin" cx="59" cy="69" rx="4.2" ry="1.4" />
  </svg>
}

/** Keep the glow on the actual orb when names, scroll position or compact layout change. */
export function CategoryFlow({ activeId, categories }: { activeId: string; categories: readonly { id: string }[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const motion = canvasThemeMotion.useValue()
  const paused = useFlowPaused()
  useLayoutEffect(() => {
    const layer = ref.current
    const items = layer?.parentElement?.querySelector<HTMLElement>('.canvas-category-items')
    if (!layer || !items) return
    const sync = () => {
      const orb = items.querySelector<HTMLElement>('.canvas-category-item[aria-pressed=true] .canvas-category-orb')
      if (!orb || !layer.offsetWidth) { layer.removeAttribute('data-located'); return }
      const bounds = layer.getBoundingClientRect()
      const viewport = items.getBoundingClientRect()
      const box = orb.getBoundingClientRect()
      const x = box.left + box.width / 2
      const within = bounds.width > 0 && x >= viewport.left && x <= viewport.right
      if (within) layer.style.setProperty('--category-center', `${(x - bounds.left) * layer.offsetWidth / bounds.width}px`)
      layer.toggleAttribute('data-located', within)
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(items)
    for (const item of items.children) observer.observe(item)
    items.addEventListener('scroll', sync, { passive: true })
    return () => {
      observer.disconnect()
      items.removeEventListener('scroll', sync)
    }
  }, [activeId, categories])
  return <div ref={ref} className="category-flow" data-moving={motion && !paused} aria-hidden>
    <Ribbon />
    <div className="category-flow__current"><Current /></div>
  </div>
}
