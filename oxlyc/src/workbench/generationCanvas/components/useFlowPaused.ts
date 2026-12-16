import { useSyncExternalStore } from 'react'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')
function subscribeMotion(notify: () => void) {
  const query = reduceMotion()
  query?.addEventListener('change', notify)
  return () => query?.removeEventListener('change', notify)
}

export function useFlowPaused() {
  const performanceMode = useCanvasPerformanceStore(s => s.enabled)
  const reduced = useSyncExternalStore(subscribeMotion, () => Boolean(reduceMotion()?.matches), () => false)
  return performanceMode || reduced
}
