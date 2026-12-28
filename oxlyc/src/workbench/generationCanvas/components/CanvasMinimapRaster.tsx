import React from 'react'
import type { MinimapRect } from './canvasMinimapGeometry'

type Props = {
  rectangles: MinimapRect[]
  selectedIds: Set<string>
  width: number
  height: number
  minX: number
  minY: number
  scale: number
  padX: number
  padY: number
  onUnavailable: () => void
}

/** One bitmap instead of a DOM element per document node. The viewport frame
 * stays in the parent; panning within the same bounds doesn't redraw this layer. */
export const CanvasMinimapRaster = React.memo(function CanvasMinimapRaster({
  rectangles, selectedIds, width, height, minX, minY, scale, padX, padY, onUnavailable,
}: Props): React.JSX.Element {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const paletteRef = React.useRef<HTMLSpanElement>(null)
  const colors = React.useRef<string[]>(undefined)
  React.useLayoutEffect(() => {
    const canvas = canvasRef.current
    const palette = paletteRef.current
    if (!canvas || !palette) return
    const context = canvas.getContext('2d')
    if (!context) { onUnavailable(); return }
    const draw = () => {
      const [normal, selected, outline] = colors.current ??= Array.from(palette.children, element => getComputedStyle(element).backgroundColor)
      const ratio = window.devicePixelRatio || 1
      const pixelWidth = Math.max(1, Math.round(width * ratio))
      const pixelHeight = Math.max(1, Math.round(height * ratio))
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, pixelWidth / ratio, pixelHeight / ratio)
      context.strokeStyle = outline
      context.lineWidth = 1
      for (const rect of rectangles) {
        const x = (rect.x - minX) * scale + padX
        const y = (rect.y - minY) * scale + padY
        const w = Math.max(3, rect.width * scale)
        const h = Math.max(3, rect.height * scale)
        context.fillStyle = selectedIds.has(rect.id) ? selected : normal
        context.fillRect(x, y, w, h)
        context.strokeRect(x, y, w, h)
      }
    }
    draw()
    // Theme changes and moving a window between different DPI displays don't
    // necessarily change graph/viewport props, but must refresh the bitmap.
    const observer = new MutationObserver(() => { colors.current = undefined; draw() })
    observer.observe(document.documentElement, {
      attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-mantine-color-scheme'],
    })
    window.addEventListener('resize', draw)
    return () => { observer.disconnect(); window.removeEventListener('resize', draw) }
  }, [rectangles, selectedIds, width, height, minX, minY, scale, padX, padY, onUnavailable])
  return <>
    <canvas ref={canvasRef} data-minimap-raster="true" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width, height, pointerEvents: 'none' }} />
    <span ref={paletteRef} hidden aria-hidden="true">
      <span className="bg-oxlyc-ink-30" /><span className="bg-oxlyc-accent" /><span className="bg-oxlyc-paper" />
    </span>
  </>
})
