import React from 'react'
import { ConnectionFlowCanvas } from './ConnectionFlowCanvas'
import { useFlowPaused } from './useFlowPaused'
import { filmTimes } from './cinematicPlasma'
import { useFilmInteraction, useConnectionHighlightSpeed, useConnectionRevealDelay, useFlowColor, useFlowStyle, type ConnectionStyle, type FlowStyle } from './connectionHighlightPreference'
import { isDecoratedStyle, revealProgress } from './connectionThemes'
import { buildFlowTrack, createFlowTrackSelector, onscreenTracks, type FlowEdge } from './connectionFlow'
import { connectionPalette, paintConnectionArt } from './connectionArt'
import { registerEdgeDragPainter } from './canvasDragPreview'

type Props = {
  edges: readonly FlowEdge[]
  starts?: React.MutableRefObject<Map<string, number> | undefined>
  pending?: readonly FlowEdge[]
  highlight: string
  strong: boolean
  art: ConnectionStyle
  preview?: boolean
  previewFlow?: FlowStyle
  onReady?: (ready: boolean) => void
}

// Keep the original batched strokes for classic lines.
function groupPaths(edges: readonly FlowEdge[]) {
  if (typeof Path2D === 'undefined') return
  const grouped = [new Path2D(), new Path2D(), new Path2D()]
  const dots = [new Path2D(), new Path2D(), new Path2D()]
  for (const edge of edges) {
    const index = edge.active ? 2 : edge.incident ? 1 : 0
    const { startX, startY, endX, endY, bend } = edge.curve
    grouped[index].moveTo(startX, startY)
    grouped[index].bezierCurveTo(startX + bend, startY, endX - bend, endY, endX, endY)
    if (edge.dot) {
      dots[index].moveTo(endX + 3.2, endY)
      dots[index].arc(endX, endY, 3.2, 0, Math.PI * 2)
    }
  }
  return { grouped, dots }
}

/** A viewport-sized surface. SVG owns hit testing, keyboard access and the fallback stroke. */
export function CanvasEdgeRaster({ edges, starts, pending, highlight, strong, art, onReady, preview = false, previewFlow }: Props) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const savedFlow = useFlowStyle()
  const style = preview ? previewFlow ?? savedFlow : savedFlow
  const color = useFlowColor()
  const speed = useConnectionHighlightSpeed()
  const paused = useFlowPaused()
  const delay = useConnectionRevealDelay()
  const interaction = useFilmInteraction()
  const film = art === 'plasmaFilm'
  const motion = !paused && (film ? interaction : style !== 'off')
  const selectTracks = React.useMemo(() => createFlowTrackSelector(art), [art])
  const tracks = React.useMemo(() => selectTracks(edges), [selectTracks, edges])
  const illustrated = React.useMemo(() => pending?.length ? tracks.concat(pending.map(edge => buildFlowTrack(edge, art))) : tracks, [tracks, pending, art])
  const paths = React.useMemo(() => art === 'classic' ? groupPaths(edges) : undefined, [art, edges])
  const latest = React.useRef({ illustrated, paths, art, highlight, strong, motion, delay, demoStart: -Infinity })
  const scheduleRef = React.useRef<() => void>(() => {})
  const animation = React.useRef<((seconds: number, now: number) => void) | undefined>(undefined)
  const onFrame = React.useCallback((seconds: number, now: number) => animation.current?.(seconds, now), [])
  React.useLayoutEffect(() => {
    const demoStart = preview && latest.current.delay !== delay ? performance.now() : latest.current.demoStart
    latest.current = { illustrated, paths, art, highlight, strong, motion, delay, demoStart }
    animation.current = undefined
    scheduleRef.current()
  }, [illustrated, paths, art, highlight, strong, motion, delay, preview])

  React.useLayoutEffect(() => {
    const canvas = ref.current
    const stage = preview ? canvas?.parentElement : canvas?.closest<HTMLElement>('.generation-canvas-v2__stage')
    const layer = preview ? null : canvas?.closest<HTMLElement>('.generation-canvas-v2__canvas')
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !stage || (!preview && !layer)) return
    let frame = 0, ready = false, elapsed = 0, lastMotion = 0
    let stageWidth = stage.clientWidth, stageHeight = stage.clientHeight
    let resolved = '', colorInput = '', isDark = false, paletteDirty = true
    let moved: FlowEdge[] | undefined
    const paint = () => {
      frame = 0
      animation.current = undefined
      const { illustrated, paths, art, highlight, strong, motion, delay, demoStart } = latest.current
      const dragging = stage.dataset.dragging === 'true'
      if (!dragging) moved = undefined
      if (!stageWidth || !stageHeight || (dragging && (!moved || art === 'classic'))) return
      const camera = layer ? new DOMMatrixReadOnly(layer.style.transform) : null
      const zoom = camera ? camera.a || 1 : stageWidth / 300
      const x = camera?.e ?? 0, y = camera?.f ?? 0
      // Only resolve the palette on a theme/colour change, never while panning.
      if (paletteDirty || colorInput !== highlight) {
        colorInput = highlight
        canvas.style.color = highlight
        const computed = getComputedStyle(canvas)
        resolved = computed.color
        isDark = computed.colorScheme === 'dark'
        paletteDirty = false
      }
      const dpr = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(4_500_000 / (stageWidth * stageHeight)))
      const width = Math.max(1, Math.round(stageWidth * dpr)), height = Math.max(1, Math.round(stageHeight * dpr))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      if (layer) canvas.style.transform = `translate(${-x / zoom}px, ${-y / zoom}px) scale(${1 / zoom})`
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.setTransform(width / stageWidth * zoom, 0, 0, height / stageHeight * zoom, width / stageWidth * x, height / stageHeight * y)
      if (art === 'classic') {
        if (!paths) { ready = false; onReady?.(false); return }
        ctx.strokeStyle = ctx.fillStyle = resolved
        ctx.lineCap = 'round'
        for (let i = 0; i < paths.grouped.length; i++) {
          ctx.globalAlpha = i === 0 ? (preview ? .58 : .34) : 1
          ctx.lineWidth = (i === 2 ? 1.5 : 1) * (strong ? 2 : 1) / zoom
          ctx.stroke(paths.grouped[i])
          ctx.fill(paths.dots[i])
        }
        ctx.globalAlpha = 1
      } else {
        const visible = onscreenTracks(moved ? moved.map(edge => buildFlowTrack(edge, art)) : illustrated, { zoom, x, y, width: stageWidth, height: stageHeight })
        const palette = connectionPalette(art, isDark, strong ? resolved : undefined)
        const decorated = isDecoratedStyle(art)
        const plasma = art === 'plasmaFilm'
        const animate = motion && visible.length > 0 && (plasma || (zoom >= .45 && visible.length <= 32))
        const draw = (now: number) => {
          const progress = !plasma && decorated && animate ? (id: string) => {
            // Pending connections get a bare cord. Otherwise letting go
            // would remove the decorations and replay them a moment later.
            if (!preview && starts?.current && !starts.current.has(id)) return 0
            return revealProgress(now - (preview ? demoStart : starts?.current?.get(id) ?? -Infinity), delay)
          } : undefined
          const time = motion ? elapsed : 0
          if (plasma) filmTimes.set(canvas, time)
          paintConnectionArt(ctx, visible, zoom, palette, time, progress)
        }
        draw(performance.now())
        if (dragging) {
          if (!canvas.hasAttribute('data-drag-art')) canvas.setAttribute('data-drag-art', '')
          return
        }
        // The existing light surface drives motion, including all pause and
        // visibility rules. Dense scenes retain the static illustrated stroke.
        if ((decorated || art === 'ribbon' || art === 'aurora') && animate) {
          animation.current = (seconds, now) => {
            if (!plasma && now - lastMotion < 32) return
            lastMotion = now
            elapsed = seconds
            ctx.clearRect(-x / zoom, -y / zoom, stageWidth / zoom + 1, stageHeight / zoom + 1)
            draw(now)
          }
        }
      }
      if (!ready) { ready = true; onReady?.(true) }
    }
    const schedule = () => {
      animation.current = undefined
      if (!frame) frame = requestAnimationFrame(paint)
    }
    scheduleRef.current = schedule
    const unregisterDrag = layer && registerEdgeDragPainter(stage, edges => {
      if (latest.current.art === 'classic' || stage.dataset.dragging !== 'true') return
      moved = edges
      cancelAnimationFrame(frame)
      paint()
    })
    const observer = new MutationObserver(schedule)
    const dragObserver = new MutationObserver(() => {
      moved = undefined
      canvas.removeAttribute('data-drag-art')
      schedule()
    })
    if (layer) {
      observer.observe(layer, { attributes: true, attributeFilter: ['style'] })
      dragObserver.observe(stage, { attributes: true, attributeFilter: ['data-dragging'] })
    }
    const themeObserver = new MutationObserver(() => { paletteDirty = true; schedule() })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-mantine-color-scheme'] })
    const resize = new ResizeObserver(() => { stageWidth = stage.clientWidth; stageHeight = stage.clientHeight; schedule() })
    resize.observe(stage)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      unregisterDrag?.()
      dragObserver.disconnect()
      observer.disconnect()
      themeObserver.disconnect()
      resize.disconnect()
      scheduleRef.current = () => {}
      animation.current = undefined
      if (ready) onReady?.(false)
    }
  }, [preview, onReady, starts])
  // Let light travel underneath opaque petals, faces and metal shells. The
  // translucent threads still catch it, without a white streak over the art.
  const under = !film && isDecoratedStyle(art)
  const glow = motion && <ConnectionFlowCanvas key="light" rasterRef={film ? ref : undefined} tracks={tracks} preview={preview} onFrame={onFrame}
    highlight={highlight} style={style} color={color} speed={speed} />
  return <>
    {under && glow}
    <canvas ref={ref} data-connection-style={art} aria-hidden="true"
      className={preview ? 'appearance-links__base' : 'generation-canvas-v2__edge-raster absolute left-0 top-0 size-full z-[2] origin-top-left pointer-events-none'} />
    {!under && glow}
  </>
}
