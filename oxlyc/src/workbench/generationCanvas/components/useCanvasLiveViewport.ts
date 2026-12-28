import React from 'react'
import { canvasBackgroundGridSize } from './generationCanvasGeometry'
import { createCanvasViewportCommitter, type CanvasViewport } from './canvasViewportCommitter'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

/** DOM camera and hit-test refs stay current even between React snapshots. */
export function useCanvasLiveViewport(seed: CanvasViewport) {
  const stageRef = React.useRef<HTMLDivElement>(null)
  const canvasLayerRef = React.useRef<HTMLDivElement>(null)
  const zoomRef = React.useRef(seed.zoom)
  const offsetRef = React.useRef(seed.offset)
  const painted = React.useRef<{ layer: HTMLDivElement | null; stage: HTMLDivElement | null; view: CanvasViewport }>(undefined)
  const [viewport, publish] = React.useState(seed)
  const paint = React.useCallback((view: CanvasViewport) => {
    zoomRef.current = view.zoom
    offsetRef.current = view.offset
    const layer = canvasLayerRef.current
    const stage = stageRef.current
    const previous = painted.current
    const zoomChanged = previous?.view.zoom !== view.zoom
    const xChanged = previous?.view.offset.x !== view.offset.x
    const yChanged = previous?.view.offset.y !== view.offset.y
    if (layer && (previous?.layer !== layer || zoomChanged || xChanged || yChanged)) layer.style.transform = `translate(${view.offset.x}px, ${view.offset.y}px) scale(${view.zoom})`
    if (stage) {
      // Registered non-inheriting properties: these cannot invalidate node styles.
      if (previous?.stage !== stage || xChanged) stage.style.setProperty('--generation-canvas-background-position-x', `${view.offset.x}px`)
      if (previous?.stage !== stage || yChanged) stage.style.setProperty('--generation-canvas-background-position-y', `${view.offset.y}px`)
      if (previous?.stage !== stage || zoomChanged) stage.style.setProperty('--generation-canvas-background-grid-size', `${canvasBackgroundGridSize(view.zoom)}px`)
    }
    painted.current = { layer, stage, view }
    const store = useGenerationCanvasStore.getState()
    // Drag/resize handlers read this value synchronously. Never throttle accuracy.
    if (store.canvasZoom !== view.zoom) store.setCanvasTransform(view.zoom, view.offset)
  }, [])
  const committer = React.useMemo(() => createCanvasViewportCommitter(seed, paint, view => {
    const store = useGenerationCanvasStore.getState()
    if (store.canvasZoom !== view.zoom || store.canvasOffset.x !== view.offset.x || store.canvasOffset.y !== view.offset.y) store.setCanvasTransform(view.zoom, view.offset)
    publish(view)
  // The seed belongs to this mounted canvas; scope changes explicitly reset it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [paint])
  React.useLayoutEffect(() => { paint(committer.read()) })
  React.useEffect(() => {
    const flush = () => committer.flush()
    window.addEventListener('blur', flush)
    return () => { committer.cancel(); window.removeEventListener('blur', flush) }
  }, [committer])
  return { viewport, liveViewport: committer, setViewport: committer.set, resetViewport: committer.reset, readViewport: committer.read, cancelViewport: committer.cancel, stageRef, canvasLayerRef, zoomRef, offsetRef }
}
