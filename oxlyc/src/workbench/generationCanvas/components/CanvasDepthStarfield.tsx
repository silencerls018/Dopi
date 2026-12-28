import React from 'react'
import { createStarfieldRenderer } from './canvasStarfieldRenderer'
import { CanvasMeteors } from './CanvasMeteors'
import type { CanvasViewportSource } from './canvasViewportCommitter'

export function CanvasDepthStarfield({ mode, zoom, offset, liveViewport }: {
  mode: 'space' | 'nebula'
  zoom: number
  offset: { x: number; y: number }
  liveViewport?: CanvasViewportSource
}): React.JSX.Element {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const twinkleRef = React.useRef<HTMLCanvasElement>(null)
  const viewport = React.useRef({ zoom, offset })
  const invalidate = React.useRef<() => void>(() => {})
  React.useLayoutEffect(() => {
    viewport.current = { zoom, offset }
    // A delayed React snapshot must never repaint an older camera position.
    if (!liveViewport) invalidate.current()
  }, [zoom, offset, liveViewport])
  React.useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { alpha: false })
    const twinkleCanvas = twinkleRef.current
    const twinkleCtx = twinkleCanvas?.getContext('2d')
    if (!canvas || !ctx || !twinkleCanvas || !twinkleCtx) return
    const render = createStarfieldRenderer(mode === 'nebula')
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let twinkleTimer: number | undefined
    const drawTwinkle = () => {
      twinkleCtx.clearRect(0, 0, twinkleCanvas.clientWidth, twinkleCanvas.clientHeight)
      if (!document.hidden) render.drawTwinkle(twinkleCtx, reducedMotion.matches ? null : window.performance.now())
    }
    const tickTwinkle = () => {
      window.clearTimeout(twinkleTimer)
      twinkleTimer = undefined
      drawTwinkle()
      if (!document.hidden && !reducedMotion.matches) twinkleTimer = window.setTimeout(tickTwinkle, 1000 / 15)
    }
    const draw = () => {
      frame = 0
      const width = canvas.clientWidth, height = canvas.clientHeight
      if (!width || !height || document.hidden) return
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr)
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth; canvas.height = pixelHeight
      }
      if (twinkleCanvas.width !== pixelWidth || twinkleCanvas.height !== pixelHeight) {
        twinkleCanvas.width = pixelWidth; twinkleCanvas.height = pixelHeight
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      twinkleCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const current = reducedMotion.matches ? { zoom: 1, offset: { x: width / 2, y: height / 2 } } : liveViewport?.read() ?? viewport.current
      render(ctx, width, height, current.zoom, current.offset)
      drawTwinkle()
    }
    const wake = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(draw) }
    // The DOM camera has moved. Paint both star layers in the same frame, without
    // waiting for throttled React reconciliation or freezing twinkle coordinates.
    invalidate.current = () => {
      if (frame) cancelAnimationFrame(frame)
      draw()
    }
    const unsubscribe = liveViewport?.subscribe(() => invalidate.current())
    const observer = new ResizeObserver(wake)
    observer.observe(canvas)
    const refreshActivity = () => { wake(); tickTwinkle() }
    document.addEventListener('visibilitychange', refreshActivity)
    reducedMotion.addEventListener('change', refreshActivity)
    wake()
    tickTwinkle()
    return () => {
      unsubscribe?.()
      invalidate.current = () => {}
      cancelAnimationFrame(frame)
      window.clearTimeout(twinkleTimer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', refreshActivity)
      reducedMotion.removeEventListener('change', refreshActivity)
      canvas.width = canvas.height = 0
      twinkleCanvas.width = twinkleCanvas.height = 0
    }
  }, [mode, liveViewport])
  return <>
    <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 z-0 h-full w-full pointer-events-none" />
    <canvas ref={twinkleRef} aria-hidden="true" className="absolute inset-0 z-0 h-full w-full pointer-events-none" />
    <CanvasMeteors />
  </>
}
