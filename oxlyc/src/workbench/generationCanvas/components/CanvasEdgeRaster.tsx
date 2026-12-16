import React from 'react'
import { ConnectionFlowCanvas } from './ConnectionFlowCanvas'
import { useFlowPaused } from './useFlowPaused'
import { useConnectionHighlightSpeed, useFlowColor, useFlowStyle } from './connectionHighlightPreference'
import type { resolveCanvasEdgePreviewGeometry } from './canvasDragPreview'
type EdgePaint = { id: string; curve: ReturnType<typeof resolveCanvasEdgePreviewGeometry>; incident: boolean; active: boolean; dot: boolean }

/** Viewport-sized raster surface; SVG owns hit testing, keyboard access and drag previews. */
export function CanvasEdgeRaster({ edges, highlight, strong, onReady }: { edges: EdgePaint[]; highlight: string; strong: boolean; onReady: (ready: boolean) => void }) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const style = useFlowStyle()
  const color = useFlowColor()
  const speed = useConnectionHighlightSpeed()
  const paused = useFlowPaused()
  const latest = React.useRef({ edges, highlight, strong, onReady })
  latest.current = { edges, highlight, strong, onReady }
  const paths = React.useMemo(() => {
    const grouped = [new Path2D(), new Path2D(), new Path2D()]
    const dots = [new Path2D(), new Path2D(), new Path2D()]
    for (const edge of edges) {
      const index = edge.active ? 2 : edge.incident ? 1 : 0
      const { path, endX, endY } = edge.curve
      grouped[index].addPath(new Path2D(path))
      if (edge.dot) { dots[index].moveTo(endX + 3.2, endY); dots[index].arc(endX, endY, 3.2, 0, Math.PI * 2) }
    }
    return { grouped, dots }
  }, [edges])
  const pathsRef = React.useRef(paths)
  pathsRef.current = paths
  const scheduleRef = React.useRef<() => void>(() => {})
  React.useLayoutEffect(() => {
    const canvas = ref.current, stage = canvas?.closest<HTMLElement>('.generation-canvas-v2__stage'), layer = canvas?.closest<HTMLElement>('.generation-canvas-v2__canvas')
    if (!canvas || !stage || !layer || typeof Path2D === 'undefined') return
    let frame = 0, ready = false
    let stageWidth = stage.clientWidth, stageHeight = stage.clientHeight
    let color = '', colorInput = ''
    let paletteDirty = true
    const paint = () => {
      frame = 0
      if (stage.dataset.dragging === 'true') return
      const context = canvas.getContext('2d')
      if (!context) return
      const camera = new DOMMatrixReadOnly(layer.style.transform)
      const zoom = camera.a || 1, dpr = Math.min(2, window.devicePixelRatio || 1)
      // Resolve theme colors only when they change, before any geometry writes.
      // Reading computed style after per-frame writes forced synchronous layout.
      if (paletteDirty || colorInput !== latest.current.highlight) {
        colorInput = latest.current.highlight
        canvas.style.color = colorInput
        color = getComputedStyle(canvas).color
        paletteDirty = false
      }
      const width = Math.max(1, Math.round(stageWidth * dpr)), height = Math.max(1, Math.round(stageHeight * dpr))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      canvas.style.left = `${-camera.e / zoom}px`
      canvas.style.top = `${-camera.f / zoom}px`
      canvas.style.width = `${stageWidth}px`
      canvas.style.height = `${stageHeight}px`
      canvas.style.transform = `scale(${1 / zoom})`
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, width, height)
      context.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * camera.e, dpr * camera.f)
      const { grouped, dots } = pathsRef.current
      for (let index = 0; index < grouped.length; index++) {
        context.globalAlpha = index === 0 ? 0.34 : 1
        context.strokeStyle = color
        context.fillStyle = context.strokeStyle
        context.lineCap = 'round'
        context.lineWidth = (index === 2 ? latest.current.strong ? 3 : 1.5 : latest.current.strong ? 2 : 1) / zoom
        context.stroke(grouped[index])
        context.fill(dots[index])
      }
      if (!ready) { ready = true; latest.current.onReady(true) }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint) }
    scheduleRef.current = schedule
    const observer = new MutationObserver(schedule)
    observer.observe(layer, { attributes: true, attributeFilter: ['style'] })
    observer.observe(stage, { attributes: true, attributeFilter: ['data-dragging'] })
    const themeObserver = new MutationObserver(() => { paletteDirty = true; schedule() })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-mantine-color-scheme'] })
    const resize = new ResizeObserver(() => { stageWidth = stage.clientWidth; stageHeight = stage.clientHeight; schedule() })
    resize.observe(stage)
    schedule()
    return () => { cancelAnimationFrame(frame); observer.disconnect(); themeObserver.disconnect(); resize.disconnect(); scheduleRef.current = () => {} }
  }, [])
  React.useLayoutEffect(() => scheduleRef.current(), [edges, highlight, strong])
  return <>
    <canvas ref={ref} className="generation-canvas-v2__edge-raster absolute left-0 top-0 z-[2] origin-top-left pointer-events-none group-data-[dragging=true]/canvas:invisible" aria-hidden="true" />
    {!paused && <ConnectionFlowCanvas edges={edges} highlight={highlight} style={style} color={color} speed={speed} />}
  </>
}
