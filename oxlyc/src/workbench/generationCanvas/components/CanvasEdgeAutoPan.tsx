import React from 'react'

type ScreenDelta = { x: number; y: number }
type Viewport = { zoom: number; offset: ScreenDelta }
type PanListener = (delta: ScreenDelta) => void

type EdgeAutoPanApi = {
  update: (clientX: number, clientY: number, onPan: PanListener) => void
  stop: () => void
}

const NOOP_API: EdgeAutoPanApi = { update: () => {}, stop: () => {} }
export const CanvasEdgeAutoPanContext = React.createContext<EdgeAutoPanApi>(NOOP_API)

const EDGE_ZONE_PX = 72
const MIN_SPEED_PX = 2
const MAX_SPEED_PX = 14

function edgeAxisDelta(position: number, start: number, size: number): number {
  const relative = position - start
  const distanceFromEnd = size - relative
  if (relative < EDGE_ZONE_PX) {
    const strength = Math.min(1, Math.max(0, (EDGE_ZONE_PX - relative) / EDGE_ZONE_PX))
    return Math.ceil(MIN_SPEED_PX + strength * (MAX_SPEED_PX - MIN_SPEED_PX))
  }
  if (distanceFromEnd < EDGE_ZONE_PX) {
    const strength = Math.min(1, Math.max(0, (EDGE_ZONE_PX - distanceFromEnd) / EDGE_ZONE_PX))
    return -Math.ceil(MIN_SPEED_PX + strength * (MAX_SPEED_PX - MIN_SPEED_PX))
  }
  return 0
}

export function computeCanvasEdgeAutoPanDelta(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): ScreenDelta {
  return {
    x: edgeAxisDelta(clientX, rect.left, rect.width),
    y: edgeAxisDelta(clientY, rect.top, rect.height),
  }
}

export function useCanvasEdgeAutoPanController(
  stageRef: React.RefObject<HTMLDivElement | null>,
  setViewport: React.Dispatch<React.SetStateAction<Viewport>>,
): EdgeAutoPanApi {
  const frameRef = React.useRef<number | null>(null)
  const pointerRef = React.useRef<{ x: number; y: number; onPan: PanListener } | null>(null)

  const stop = React.useCallback(() => {
    const wasActive = pointerRef.current !== null || frameRef.current !== null
    pointerRef.current = null
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    if (wasActive) stageRef.current?.removeAttribute('data-viewport-moving')
  }, [stageRef])

  const tick = React.useCallback(() => {
    frameRef.current = null
    const pointer = pointerRef.current
    const stage = stageRef.current
    if (!pointer || !stage) return
    const delta = computeCanvasEdgeAutoPanDelta(pointer.x, pointer.y, stage.getBoundingClientRect())
    if (delta.x !== 0 || delta.y !== 0) {
      if (stage.getAttribute('data-viewport-moving') !== 'true') stage.setAttribute('data-viewport-moving', 'true')
      setViewport((current) => ({
        ...current,
        offset: { x: current.offset.x + delta.x, y: current.offset.y + delta.y },
      }))
      pointer.onPan(delta)
    } else {
      stage.removeAttribute('data-viewport-moving')
      // No edge movement: sleep until the next pointer update instead of
      // measuring layout every display frame while the pointer is stationary.
      return
    }
    // onPan may end/cancel the gesture. Do not restart a stopped controller.
    if (pointerRef.current === pointer) frameRef.current = window.requestAnimationFrame(tick)
  }, [setViewport, stageRef])

  const update = React.useCallback((clientX: number, clientY: number, onPan: PanListener) => {
    pointerRef.current = { x: clientX, y: clientY, onPan }
    if (frameRef.current === null) frameRef.current = window.requestAnimationFrame(tick)
  }, [tick])

  React.useEffect(() => stop, [stop])
  return React.useMemo(() => ({ update, stop }), [stop, update])
}

export function useCanvasEdgeAutoPan(): EdgeAutoPanApi {
  return React.useContext(CanvasEdgeAutoPanContext)
}
