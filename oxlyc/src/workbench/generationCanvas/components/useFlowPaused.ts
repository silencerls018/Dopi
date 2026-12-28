import { useSyncExternalStore } from 'react'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')
function subscribeMotion(notify: () => void) {
  const query = reduceMotion()
  query?.addEventListener('change', notify)
  return () => query?.removeEventListener('change', notify)
}

export function useFlowPauseReason() {
  const performanceMode = useCanvasPerformanceStore(s => s.enabled)
  const reduced = useSyncExternalStore(subscribeMotion, () => Boolean(reduceMotion()?.matches), () => false)
  if (reduced) return performanceMode ? 'both' : 'system'
  return performanceMode ? 'performance' : null
}

export function useFlowPaused() {
  return useFlowPauseReason() !== null
}
