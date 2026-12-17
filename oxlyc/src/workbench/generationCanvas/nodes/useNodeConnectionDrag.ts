import React from 'react'
import { canvasDragExceededThreshold } from '../components/canvasPointerGestureModel'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'

/** Hover is a hint; only a held primary pointer moving in screen pixels starts a wire. */
export function useNodeConnectionDrag(nodeId: string, onTap?: (side: ConnectionAnchorSide) => void) {
  const pendingCleanup = React.useRef<(() => void) | null>(null)
  React.useEffect(() => () => pendingCleanup.current?.(), [nodeId])

  return React.useCallback((event: React.PointerEvent<HTMLElement>, side: ConnectionAnchorSide = 'right') => {
    if (event.button !== 0 || event.ctrlKey && /Mac|iPhone|iPad/.test(navigator.platform)) return
    event.preventDefault()
    event.stopPropagation()
    pendingCleanup.current?.()
    const { clientX, clientY, pointerId, currentTarget } = event
    const cleanup = () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cleanup, true)
      window.removeEventListener('mousedown', cancelSecondary, true)
      window.removeEventListener('keydown', cancelEscape, true)
      window.removeEventListener('blur', cleanup)
      pendingCleanup.current = null
    }
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      if ((next.buttons & 1) === 0 || (next.buttons & 2) !== 0) { cleanup(); return }
      if (!canvasDragExceededThreshold(clientX, clientY, next.clientX, next.clientY)) return
      cleanup()
      if (currentTarget.hasPointerCapture(pointerId)) currentTarget.releasePointerCapture(pointerId)
      useGenerationCanvasStore.getState().startConnection(nodeId, side)
    }
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      cleanup()
      if (next.button !== 0) return
      // A single card's magnetic area acts like blank canvas. A batch control
      // must leave the selection intact so the user can try dragging again.
      if (onTap) onTap(side)
      else useGenerationCanvasStore.getState().clearSelection()
    }
    const cancelSecondary = (next: MouseEvent) => { if (next.button === 2) cleanup() }
    const cancelEscape = (next: KeyboardEvent) => { if (next.key === 'Escape') cleanup() }
    pendingCleanup.current = cleanup
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cleanup, true)
    window.addEventListener('mousedown', cancelSecondary, true)
    window.addEventListener('keydown', cancelEscape, true)
    window.addEventListener('blur', cleanup)
  }, [nodeId, onTap])
}
