import { useEffect, useRef, useState } from 'react'
import { useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'

/** Listen to the owning control, or just the glyph for non-interactive status marks. */
export function useDotHover(enabled: boolean, autoplay = false) {
  const ref = useRef<SVGSVGElement>(null)
  const [hovered, setHovered] = useState(false)
  const performance = useCanvasPerformanceStore((state) => state.enabled)
  useEffect(() => {
    // Status indicators must run without pointer input; actions remain hover driven.
    if (autoplay || !enabled || performance) return
    const glyph = ref.current
    if (!glyph) return
    const target = glyph.closest('button, a, [role="button"]') ?? glyph
    const enter = () => setHovered(!target.matches(':disabled, [aria-disabled="true"]') && target.matches(':hover'))
    const leave = () => setHovered(false)
    enter()
    target.addEventListener('pointerenter', enter)
    target.addEventListener('pointerleave', leave)
    target.addEventListener('pointercancel', leave)
    window.addEventListener('blur', leave)
    return () => {
      target.removeEventListener('pointerenter', enter)
      target.removeEventListener('pointerleave', leave)
      target.removeEventListener('pointercancel', leave)
      window.removeEventListener('blur', leave)
    }
  }, [enabled, performance, autoplay])
  return { ref, hovered: enabled && !performance && hovered, motionEnabled: enabled && !performance, animated: enabled && !performance && (autoplay || hovered) }
}
