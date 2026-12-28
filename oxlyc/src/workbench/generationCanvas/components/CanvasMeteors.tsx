import React from 'react'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { startCanvasMeteors } from './canvasMeteorScheduler'

export function CanvasMeteors(): React.JSX.Element {
  const ref = React.useRef<HTMLDivElement>(null)
  const performance = useCanvasPerformanceStore(state => state.enabled)
  React.useEffect(() => {
    if (!performance && ref.current) return startCanvasMeteors(ref.current)
  }, [performance])
  return <div ref={ref} aria-hidden="true" className="absolute inset-0 z-0 overflow-hidden pointer-events-none" />
}
