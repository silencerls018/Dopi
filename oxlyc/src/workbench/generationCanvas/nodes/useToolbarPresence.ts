import { useEffect, useState } from 'react'
import { useReducedMotion } from 'framer-motion'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'

/** Only a toolbar leaving the screen owns a short timer. Inactive nodes do not. */
export function useToolbarPresence(visible: boolean): boolean {
  const performanceMode = useCanvasPerformanceStore(state => state.enabled)
  const reducedMotion = useReducedMotion()
  const [present, setPresent] = useState(visible)
  useEffect(() => {
    if (visible) { setPresent(true); return }
    if (performanceMode || reducedMotion) { setPresent(false); return }
    if (!present) return
    const timer = setTimeout(() => setPresent(false), 120)
    return () => clearTimeout(timer)
  }, [visible, performanceMode, reducedMotion, present])
  return visible || (!performanceMode && !reducedMotion && present)
}
