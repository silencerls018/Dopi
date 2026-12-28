import { useEffect, type RefObject } from 'react'
import { useSelectionTidyFeedback } from './selectionTidyFeedback'

/** Keep small arrangements in place; reveal the entire square after large moves. */
export function useSelectionTidyViewport({ categoryId, stageRef, zoomRef, offsetRef, animateViewportTo }: {
  categoryId: string
  stageRef: RefObject<HTMLDivElement | null>
  zoomRef: RefObject<number>
  offsetRef: RefObject<{ x: number; y: number }>
  animateViewportTo: (zoom: number, offset: { x: number; y: number }, duration?: number) => void
}): void {
  const result = useSelectionTidyFeedback(state => state.result)
  useEffect(() => {
    if (!result?.layout || result.categoryId !== categoryId || !stageRef.current) return
    const { width, height } = stageRef.current.getBoundingClientRect()
    if (!width || !height) return
    const bounds = result.layout.bounds
    const zoom = zoomRef.current || 1
    const offset = offsetRef.current || { x: 0, y: 0 }
    const padding = 80
    if (bounds.x * zoom + offset.x >= padding && bounds.y * zoom + offset.y >= padding &&
      (bounds.x + bounds.width) * zoom + offset.x <= width - padding &&
      (bounds.y + bounds.height) * zoom + offset.y <= height - padding) return
    const nextZoom = Math.min(zoom, Math.max(1, width - padding * 2) / bounds.width, Math.max(1, height - padding * 2) / bounds.height)
    animateViewportTo(nextZoom, {
      x: width / 2 - (bounds.x + bounds.width / 2) * nextZoom,
      y: height / 2 - (bounds.y + bounds.height / 2) * nextZoom,
    }, 220)
  }, [result, categoryId, stageRef, zoomRef, offsetRef, animateViewportTo])
}
