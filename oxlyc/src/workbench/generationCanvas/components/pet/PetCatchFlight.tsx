import { useLayoutEffect, useRef } from 'react'
import './petCatchFlight.css'

const star = 'M0 -7 Q1.1 -1 5.7 0 Q1 1 0 7 Q-1 1 -5.7 0 Q-1 -1 0 -7Z'

// A draggable pet can be right against any edge. Keep both drop hints
// inside the visible canvas without moving the actual drop target.
export function IncomingHint({ wire, children }: { wire: boolean; children: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const hint = ref.current, actor = hint?.parentElement, layer = actor?.parentElement
    if (!hint || !actor || !layer) return
    const place = () => {
      const box = actor.getBoundingClientRect(), area = layer.getBoundingClientRect()
      if (!area.width || !box.width) return
      const scale = layer.clientWidth / area.width
      const above = (box.top - area.top) * scale, below = (area.bottom - box.bottom) * scale
      const height = hint.offsetHeight + 14
      const bottom = (wire && below >= height) || (above < height && below > above)
      hint.toggleAttribute('data-below', bottom)
      const half = hint.offsetWidth / 2 + 4, fromLeft = (box.left - area.left) * scale
      const x = Math.min(layer.clientWidth - half, Math.max(half, fromLeft + actor.offsetWidth / 2))
      hint.style.left = x - fromLeft + 'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(layer)
    resize.observe(actor)
    resize.observe(hint)
    const move = new MutationObserver(place)
    move.observe(actor, { attributeFilter: ['style'] })
    return () => { resize.disconnect(); move.disconnect() }
  }, [wire])
  return <span ref={ref} className={wire ? 'pet-incoming pet-incoming--wire' : 'pet-incoming'}>{children}</span>
}

// The palms in the open-arms drawing stay inside the existing drop target.
// All artwork uses figure coordinates so the cue grows with her, not the board.
export function OpenHands() {
  return <svg data-pet-palms="" viewBox="0 0 98 98" aria-hidden="true" focusable="false">
    <g fill="#ffdb7e" stroke="#fffcf0" strokeWidth="1.1" strokeLinejoin="round">
      <path d={star} transform="translate(17 48) rotate(-12)" />
      <path d={star} transform="translate(79 57) rotate(12) scale(.78)" />
    </g>
    <g fill="#ffafc8" stroke="#fff6f8" strokeWidth=".95">
      <path d={star} transform="translate(16 62) scale(.51)" />
      <path d={star} transform="translate(82 44) scale(.65)" />
    </g>
    <g fill="none" stroke="#fff5dd" strokeWidth="1.75" strokeLinecap="round">
      <path d="M24 43l-2-4M11 54l-4-1M74 44l1-4M86 51l4-2" />
    </g>
  </svg>
}

export function PrintWings() {
  return <svg className="pet-print-wings" viewBox="0 0 70 47" fill="none" aria-hidden="true" focusable="false">
    {[-1, 1].map(side => <g key={side} transform={side < 0 ? 'translate(70) scale(-1 1)' : undefined}>
      <g className="pet-print-wing" strokeLinejoin="round" strokeLinecap="round">
        <path d="M-1 18C-9 17 -13 10 -19 7C-27 3 -31 10 -23 18C-30 17 -28 27 -19 28C-24 33 -14 38 -5 31Q-2 28 -1 27Z"
          fill="#fffaf4" stroke="#a979a4" strokeWidth="1.7" />
        <path d="M-22 18q4 4 9 4M-19 28l7-1" stroke="#ecc3d1" strokeWidth="1.8" />
      </g>
    </g>)}
    <path d="M35 5C33 3 26 -1 27 -5C28 -10 33 -10 35 -6C38 -10 43 -10 43 -5C44 -1 37 4 35 5Z"
      fill="#ff8daa" stroke="#fff6f3" strokeWidth="1.8" />
  </svg>
}
