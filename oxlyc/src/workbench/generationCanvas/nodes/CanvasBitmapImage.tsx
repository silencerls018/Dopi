import React from 'react'
import { canvasImageBitmapCache, canvasImageWidthTier, type CanvasImageHandle } from './canvasImageBitmapCache'
import { useCanvasMediaZoom } from './canvasMediaZoom'
import { canvasImageBackingSize } from './canvasImageBackingSize'
import { afterCanvasInteraction, canvasInteractionBusy } from '../components/canvasInteractionQuiet'
import { canvasImagePresentation } from './canvasImagePresentation'

type Props = {
  src: string
  displayWidth: number
  className?: string
  style?: React.CSSProperties
  alt?: string
  priority?: boolean
  crossOrigin?: React.ImgHTMLAttributes<HTMLImageElement>['crossOrigin']
  onReady: () => void
  onFallback: () => void
  onNaturalSize?: (width: number, height: number) => void
}
export function CanvasBitmapImage({ src, displayWidth, className, style, alt = '', priority, crossOrigin, onReady, onFallback, onNaturalSize }: Props) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const handleRef = React.useRef<CanvasImageHandle | null>(null)
  const handleSrc = React.useRef('')
  const callbacks = React.useRef({ onReady, onFallback, onNaturalSize })
  callbacks.current = { onReady, onFallback, onNaturalSize }
  const bucket = useCanvasMediaZoom()
  const tier = canvasImageWidthTier(displayWidth, bucket, typeof window === 'undefined' ? 1 : window.devicePixelRatio)
  const sizeRef = React.useRef({ bucket })
  sizeRef.current = { bucket }
  const [nearby, setNearby] = React.useState(true)
  const reported = React.useRef({ src: '', width: 0, height: 0 })
  const visibleRef = React.useRef(priority === true)
  const paintedRef = React.useRef<{ bitmap: ImageBitmap; width: number; height: number; fit: string }>(undefined)
  const draw = React.useCallback(() => {
    const canvas = canvasRef.current, handle = handleRef.current
    if (!canvas || !handle || !canvas.clientWidth || !canvas.clientHeight) return
    const image = handle.bitmap
    const { width: backingWidth, height: backingHeight } = canvasImageBackingSize(canvas.clientWidth, canvas.clientHeight, sizeRef.current.bucket, window.devicePixelRatio || 1, image.width, image.height)
    const fit = getComputedStyle(canvas).objectFit
    const painted = paintedRef.current
    if (painted?.bitmap === handle.bitmap && painted.width === backingWidth && painted.height === backingHeight && painted.fit === fit) return
    if (canvas.width !== backingWidth) canvas.width = backingWidth
    if (canvas.height !== backingHeight) canvas.height = backingHeight
    const context = canvas.getContext('2d')
    if (!context) { callbacks.current.onFallback(); return }
    context.clearRect(0, 0, backingWidth, backingHeight)
    const ratio = fit === 'cover' ? Math.max(canvas.width / image.width, canvas.height / image.height) : Math.min(canvas.width / image.width, canvas.height / image.height)
    const width = image.width * ratio, height = image.height * ratio
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
    paintedRef.current = { bitmap: image, width: backingWidth, height: backingHeight, fit }
    canvas.dataset.previewWidth = String(image.width)
    canvas.dataset.naturalWidth = String(handle.naturalWidth)
    canvas.dataset.naturalHeight = String(handle.naturalHeight)
  }, [])
  const present = React.useCallback(() => {
    draw()
    const handle = handleRef.current
    if (!handle || handleSrc.current !== src || !canvasRef.current?.clientWidth) return
    if (reported.current.src !== src || reported.current.width !== handle.naturalWidth || reported.current.height !== handle.naturalHeight) {
      callbacks.current.onNaturalSize?.(handle.naturalWidth, handle.naturalHeight)
    }
    if (reported.current.src !== src) callbacks.current.onReady()
    reported.current = { src, width: handle.naturalWidth, height: handle.naturalHeight }
  }, [draw, src])
  const scheduleDraw = React.useCallback(() => canvasImagePresentation.add(present), [present])
  React.useEffect(() => () => canvasImagePresentation.remove(present), [present])
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => setNearby(entries.some((entry) => entry.isIntersecting)), { root: canvas.closest('.generation-canvas-v2__stage'), rootMargin: '320px' })
    const visible = new IntersectionObserver((entries) => { visibleRef.current = entries.some((entry) => entry.isIntersecting) }, { root: canvas.closest('.generation-canvas-v2__stage') })
    observer.observe(canvas)
    visible.observe(canvas)
    return () => { observer.disconnect(); visible.disconnect() }
  }, [])
  React.useLayoutEffect(() => {
    if (!nearby) return
    const handle = canvasImageBitmapCache.acquireCached(src, tier, crossOrigin === 'use-credentials' ? 'include' : 'same-origin', true)
    if (!handle) return
    handleRef.current?.release()
    handleRef.current = handle
    handleSrc.current = src
    // Returning cards already own a warm bitmap; reveal it before first paint.
    present()
  }, [src, tier, nearby, crossOrigin, present])
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!nearby) {
      handleRef.current?.release()
      handleRef.current = null
      paintedRef.current = undefined
      if (canvas) { canvas.width = 1; canvas.height = 1 }
      return
    }
    const controller = new AbortController()
    const acquire = () => { void canvasImageBitmapCache.acquire(src, tier, controller.signal, visibleRef.current || priority ? 0 : 100, crossOrigin === 'use-credentials' ? 'include' : 'same-origin').then((handle) => {
      if (controller.signal.aborted) { handle.release(); return }
      handleRef.current?.release()
      handleRef.current = handle
      handleSrc.current = src
      scheduleDraw()
    }, (error: Error) => { if (!controller.signal.aborted && error.name !== 'AbortError') callbacks.current.onFallback() })
    }
    // Keep the painted image during a gesture; sharpen after input settles.
    const cancel = handleRef.current && canvasInteractionBusy() ? afterCanvasInteraction(acquire) : (acquire(), undefined)
    return () => { cancel?.(); controller.abort() }
  }, [src, tier, nearby, crossOrigin, priority, scheduleDraw])
  React.useEffect(() => {
    scheduleDraw()
  }, [bucket, scheduleDraw])
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(scheduleDraw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [scheduleDraw])
  React.useEffect(() => () => {
    handleRef.current?.release()
    handleRef.current = null
    const canvas = canvasRef.current
    if (canvas) { canvas.width = 1; canvas.height = 1 }
  }, [])
  return <canvas ref={canvasRef} role="img" aria-label={alt} className={className} data-node-preview-bitmap="true" style={{ ...style, display: 'block', contentVisibility: 'auto' }} />
}
