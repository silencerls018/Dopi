import { useLayoutEffect, useRef, type RefObject } from 'react'
import { scheduleAfterWindowReturn } from '../../common/scheduleAfterWindowReturn'
import { flowLight, onscreenTracks, paintConnectionFlow, type FlowTrack, type FlowView } from './connectionFlow'
import { connectionFlowRate, type FlowColor, type FlowStyle } from './connectionHighlightPreference'

type Props = {
  tracks: FlowTrack[]
  onFrame: (elapsed: number, now: number) => void
  highlight: string
  style: FlowStyle
  color: FlowColor
  speed: number
  preview?: boolean
  // The film brush paints its own light. Drive the existing raster from
  // the same visibility-aware clock without allocating a second surface.
  rasterRef?: RefObject<HTMLCanvasElement | null>
}

// The stage and the miniature preview share a single renderer. Neither has an
// animation component (or a timer) per edge. A moving stroke shares this clock.
export function ConnectionFlowCanvas(props: Props) {
  if (!props.tracks.length || (!props.rasterRef && props.style === 'off')) return null
  return <LightSurface {...props} />
}

function LightSurface({ tracks, onFrame, highlight, preview, style, color, speed, rasterRef }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const state = useRef({ tracks, style, color, speed })
  const invalidate = useRef<(palette: boolean) => void>(() => {})
  useLayoutEffect(() => {
    state.current = { tracks, style, color, speed }
    invalidate.current(false)
  }, [tracks, style, color, speed])
  useLayoutEffect(() => invalidate.current(true), [color, highlight])

  useLayoutEffect(() => {
    const canvas = (rasterRef ?? canvasRef).current
    const area = preview ? canvas?.parentElement : canvas?.closest<HTMLElement>('.generation-canvas-v2__stage')
    const layer = preview ? null : canvas?.closest<HTMLElement>('.generation-canvas-v2__canvas')
    const context = canvas?.getContext('2d')
    if (!canvas || !area || !context || (!preview && !layer)) return
    const workspace = area.closest('.workbench-shell__workspace')
    const root = document.documentElement
    let visible = true, dirty = true, paletteDirty = true
    let raf = 0, last = 0, elapsed = 0
    let cancelReturn: (() => void) | undefined
    let view: FlowView, light: ReturnType<typeof flowLight>
    let inView: ReturnType<typeof onscreenTracks> = []
    let width = area.clientWidth, height = area.clientHeight
    function pause() {
      if (raf) cancelAnimationFrame(raf)
      raf = last = 0
    }
    const isHidden = () => document.hidden || !visible || !width || !height ||
      root.dataset.canvasPerformance === 'true' || workspace?.getAttribute('aria-hidden') === 'true' ||
      area.dataset.dragging === 'true'
    const draw = (now: number) => {
      raf = 0
      if (last && now - last < (rasterRef ? (inView.length > 12 ? 63 : 30) : inView.length > 70 ? 32 : 15)) {
        raf = requestAnimationFrame(draw)
        return
      }
      if (dirty) {
        if (isHidden()) { pause(); return }
        const camera = layer ? new DOMMatrixReadOnly(layer.style.transform) : null
        const zoom = camera ? camera.a || 1 : width / 300
        const x = camera?.e ?? 0, y = camera?.f ?? 0
        view = { zoom, x, y, width, height }
        inView = onscreenTracks(state.current.tracks, view)
        if (!rasterRef) {
          if (paletteDirty) {
            light = flowLight(getComputedStyle(canvas).color, state.current.color === 'white')
            paletteDirty = false
          }
          // Bound the animated surface on high-DPI and ultrawide displays.
          const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4_500_000 / (width * height)))
          const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
          if (canvas.width !== w) canvas.width = w
          if (canvas.height !== h) canvas.height = h
          if (layer) canvas.style.transform = `translate(${-x / zoom}px, ${-y / zoom}px) scale(${1 / zoom})`
          context.setTransform(w / width * zoom, 0, 0, h / height * zoom, w / width * x, h / height * y)
        }
        dirty = false
      }
      if (!rasterRef) context.clearRect(-view.x / view.zoom, -view.y / view.zoom, view.width / view.zoom + 1, view.height / view.zoom + 1)
      if (!inView.length) { pause(); return }
      const options = state.current
      if (last) elapsed += Math.min(66, now - last) * (rasterRef ? 1 : connectionFlowRate(options.speed)) / 1000
      last = now
      onFrame(elapsed, now)
      if (!rasterRef && options.style !== 'off') paintConnectionFlow(context, inView, view, elapsed, options.style, light)
      raf = requestAnimationFrame(draw)
    }
    function refresh(palette = false) {
      dirty = true
      paletteDirty ||= palette
      if (isHidden()) pause()
      else if (!raf && !cancelReturn) raf = requestAnimationFrame(draw)
    }
    invalidate.current = refresh
    const wake = () => refresh()
    const observer = new MutationObserver(wake)
    if (layer) {
      observer.observe(layer, { attributes: true, attributeFilter: ['style'] })
      observer.observe(area, { attributes: true, attributeFilter: ['data-dragging'] })
    }
    if (workspace) observer.observe(workspace, { attributes: true, attributeFilter: ['aria-hidden', 'hidden'] })
    const palette = new MutationObserver(() => refresh(true))
    palette.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-mantine-color-scheme', 'data-canvas-performance'] })
    const resize = new ResizeObserver(() => { width = area.clientWidth; height = area.clientHeight; refresh() })
    resize.observe(area)
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh() })
    intersection.observe(area)
    const visibilityChanged = () => {
      cancelReturn?.()
      cancelReturn = undefined
      pause()
      // Present the last frame first. Keep phase and the backing store so the
      // window doesn't reallocate a full-size surface or replay missed frames.
      if (!document.hidden) {
        cancelReturn = scheduleAfterWindowReturn(() => { cancelReturn = undefined; refresh() })
      }
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    refresh()
    return () => {
      pause()
      cancelReturn?.()
      invalidate.current = () => {}
      observer.disconnect()
      palette.disconnect()
      resize.disconnect()
      intersection.disconnect()
      document.removeEventListener('visibilitychange', visibilityChanged)
    }
  }, [preview, onFrame, rasterRef])

  if (rasterRef) return null
  return <canvas ref={canvasRef} data-connection-flow={style} aria-hidden="true" className={preview ? 'appearance-links__flow' : 'generation-canvas-v2__edge-flow'}
    style={{ color: color === 'white' ? 'light-dark(#506f9c, #bbdaff)' : highlight }} />
}
