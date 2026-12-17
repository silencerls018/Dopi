import { useLayoutEffect, useRef } from 'react'
import { buildFlowTrack } from './connectionFlow'
import { connectionPalette, paintConnectionArt } from './connectionArt'
import type { ConnectionStyle } from './connectionHighlightPreference'

// A still swatch uses the same brush as the main canvas, with no frame loop.
export function ConnectionStyleSample({ art }: { art: ConnectionStyle }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight
      if (!w || !h) return
      const scheme = getComputedStyle(canvas).colorScheme
      canvas.width = w * 2
      canvas.height = h * 2
      ctx.scale(2, 2)
      const curve = { startX: 5, startY: h * .71, endX: w - 5, endY: h * .29, bend: w * .39 }
      if (art === 'classic') {
        ctx.beginPath()
        ctx.moveTo(curve.startX, curve.startY)
        ctx.bezierCurveTo(curve.startX + curve.bend, curve.startY, curve.endX - curve.bend, curve.endY, curve.endX, curve.endY)
        ctx.strokeStyle = scheme === 'dark' ? '#b7c2d6' : '#637089'
        ctx.lineWidth = 1.3
        ctx.stroke()
      } else {
        const track = buildFlowTrack({ id: 'swatch-' + art, active: false, incident: false, curve }, art)
        paintConnectionArt(ctx, [{ track, start: 0, end: track.length }], 1, connectionPalette(art, scheme === 'dark'), 0)
      }
    }
    const resize = new ResizeObserver(draw)
    resize.observe(canvas)
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-mantine-color-scheme'] })
    draw()
    return () => { resize.disconnect(); theme.disconnect() }
  }, [art])
  return <canvas ref={ref} aria-hidden="true" />
}
