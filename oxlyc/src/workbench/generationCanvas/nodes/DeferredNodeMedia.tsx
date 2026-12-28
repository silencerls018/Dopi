import React from 'react'
import { enqueueCanvasPreview, useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { OriginalRecoveryNotice } from '../../../media/OriginalRecoveryNotice'
import { canRecoverOriginal } from '../../../media/recoverOriginal'
import { OxlycImage, type OxlycImageProps } from '../../../design/media'
import { cn } from '../../../utils/cn'
import { useDeferredNodeMediaSrc } from './deferredNodeMediaQueue'
import { useCanvasMediaZoom } from './canvasMediaZoom'
import { canUseResponsiveImagePreview } from './responsiveNodeImage'
import { CanvasBitmapImage } from './CanvasBitmapImage'
import type { ImageMeasurements } from './nodeMediaMeasurements'
import { canvasImageBitmapCache } from './canvasImageBitmapCache'
import { canvasVideoPosterKey, rememberCanvasVideoPoster, CANVAS_VIDEO_POSTER_WIDTH } from './canvasVideoPoster'

export const DeferredNodeMediaPlaceholder = React.forwardRef<HTMLDivElement, { className?: string }>(
  function DeferredNodeMediaPlaceholder({ className }, ref): React.JSX.Element {
  return (
    <div
      ref={ref}
      className={cn('generation-canvas-v2-node__media-loading', className)}
      aria-hidden="true"
    />
  )
  },
)

export type DeferredNodeImageProps = Omit<OxlycImageProps, 'src'> & {
  src: string
  readOnly?: boolean
  previewSrc?: string
  displayWidth?: number
  priority?: boolean
  placeholderClassName?: string
} & ImageMeasurements

export function DeferredNodeImage({
  src,
  readOnly = false,
  previewSrc,
  displayWidth,
  priority = false,
  placeholderClassName,
  className,
  onLoad,
  onError,
  onNaturalSize,
  onPreviewAspectRatio,
  ...props
}: DeferredNodeImageProps): React.JSX.Element {
  const performanceMode = useCanvasPerformanceStore((state) => state.enabled)
  const performancePreview = useCanvasPerformanceStore((state) => state.entries[src])
  React.useEffect(() => { if (performanceMode) enqueueCanvasPreview(src, 'image', true) }, [performanceMode, src])
  const devicePixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const mediaZoom = useCanvasMediaZoom()
  // Provider previews and bitmap tiers follow the same settled zoom.
  const shouldUsePreview = canUseResponsiveImagePreview({
      fullSrc: src,
      previewSrc,
      displayWidth,
      // Provider thumbnails have no reliable pixel-size metadata. Retain their
      // conservative source-switch boundary while bitmap backing uses finer zoom.
      zoom: 2 ** Math.ceil(Math.log2(mediaZoom)),
      devicePixelRatio,
    })
  const [failedPreviewSrc, setFailedPreviewSrc] = React.useState('')
  const [nativeOnlySrc, setNativeOnlySrc] = React.useState('')
  const [failedOriginal, setFailedOriginal] = React.useState('')
  const resetOriginal = React.useCallback(() => { setFailedOriginal(''); setNativeOnlySrc('') }, [])
  React.useEffect(() => { setFailedOriginal('') }, [src])
  const unavailable = performanceMode && performancePreview?.sourceUnavailable === true
  const normalizedPreviewSrc = previewSrc?.trim() || ''
  const resolvedSrc = unavailable ? '' : performanceMode && performancePreview?.status !== 'failed'
    ? performancePreview?.result?.url || ''
    : shouldUsePreview && failedPreviewSrc !== normalizedPreviewSrc ? normalizedPreviewSrc : src
  const credentials = props.crossOrigin === 'use-credentials' ? 'include' : 'same-origin'
  const cachedSrc = resolvedSrc && displayWidth && !onLoad && nativeOnlySrc !== resolvedSrc
    ? canvasImageBitmapCache.hasCached(resolvedSrc, credentials) ? resolvedSrc : canvasImageBitmapCache.hasCached(src, credentials) ? src : undefined
    : undefined
  const media = useDeferredNodeMediaSrc({ src: resolvedSrc, kind: 'image', priority, preloadNearby: Boolean(resolvedSrc) && resolvedSrc !== src, retainPrevious: true, cachedSrc })
  const showingFullResolution = media.deferredSrc === src
  function reportSize(width: number, height: number) {
    // retainPrevious may still be painting the last result during a source change.
    if (showingFullResolution) return onNaturalSize?.(width, height)
    if (!media.deferredSrc || media.deferredSrc !== resolvedSrc) return
    const cached = performanceMode ? performancePreview?.result : undefined
    if (cached?.width && cached.height) return onNaturalSize?.(cached.width, cached.height)
    if (onPreviewAspectRatio?.(width / height) === false && !cached) setFailedPreviewSrc(normalizedPreviewSrc)
  }
  const hideUntilReady = media.loading && !media.hasLoadedMedia
  if (unavailable || (failedOriginal && failedOriginal === src && performancePreview?.status !== 'ready')) {
    return <OriginalRecoveryNotice key={src} url={src} unavailable={unavailable} readOnly={readOnly} onRecovered={resetOriginal} />
  }
  return (
    <>
      {hideUntilReady || (performanceMode && !resolvedSrc) ? <DeferredNodeMediaPlaceholder ref={media.placeholderRef} className={placeholderClassName} /> : null}
      {media.deferredSrc && displayWidth && !onLoad && nativeOnlySrc !== media.deferredSrc ? (
        <CanvasBitmapImage
          src={media.deferredSrc}
          displayWidth={displayWidth}
          className={cn(className, hideUntilReady && 'opacity-0')}
          style={props.style}
          alt={props.alt}
          crossOrigin={props.crossOrigin}
          priority={priority}
          onReady={media.markLoaded}
          onNaturalSize={reportSize}
          onFallback={() => setNativeOnlySrc(media.deferredSrc || '')}
        />
      ) : media.deferredSrc ? (
        <OxlycImage
          {...props}
          src={media.deferredSrc}
          className={cn(className, hideUntilReady && 'opacity-0')}
          onLoad={(event) => {
            media.markLoaded()
            if (showingFullResolution) onLoad?.(event)
            reportSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
          }}
          onError={(event) => {
            media.markFailed()
            if (performanceMode && performancePreview?.status === 'ready') {
              useCanvasPerformanceStore.setState((state) => ({ entries: { ...state.entries, [src]: { status: 'failed' } } }))
              return
            }
            if (!showingFullResolution && normalizedPreviewSrc) {
              // 缩略图失效时自动回退原图，不把可恢复问题上抛成节点错误。
              setFailedPreviewSrc(normalizedPreviewSrc)
              return
            }
            if (showingFullResolution && canRecoverOriginal(src)) setFailedOriginal(src)
            onError?.(event)
          }}
        />
      ) : null}
    </>
  )
}

export type DeferredNodeVideoProps = React.VideoHTMLAttributes<HTMLVideoElement> & {
  src: string
  priority?: boolean
  placeholderClassName?: string
}

const VIDEO_POSTER_FRAME_TIME_SECONDS = 0.05

/**
 * `preload="metadata"` only guarantees dimensions/duration. Chromium may not
 * decode a drawable frame until playback starts, leaving an otherwise healthy
 * canvas video node blank. A tiny seek requests just the first media range,
 * without turning every visible node into a full-video preload.
 */
function requestVideoPosterFrame(video: HTMLVideoElement): void {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return
  if (!Number.isFinite(video.duration) || video.duration <= 0) return
  try {
    video.currentTime = Math.min(VIDEO_POSTER_FRAME_TIME_SECONDS, video.duration / 2)
  } catch {
    /* Seeking can be temporarily unavailable for a malformed/streaming source. */
  }
}

function releaseDetachedVideo(video: HTMLVideoElement): void {
  if (video.isConnected || !video.hasAttribute('src')) return
  video.pause()
  video.removeAttribute('src')
  try {
    video.load()
  } catch {
    /* Some test DOMs do not implement media loading. */
  }
}

function CachedNodeVideoPoster({ src, credentials, className, style }: {
  src: string; credentials: RequestCredentials; className?: string; style?: React.CSSProperties
}) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useLayoutEffect(() => {
    const handle = canvasImageBitmapCache.acquireCached(canvasVideoPosterKey(src), CANVAS_VIDEO_POSTER_WIDTH, credentials, true)
    const canvas = ref.current
    if (!handle || !canvas) { handle?.release(); return }
    canvas.width = handle.bitmap.width
    canvas.height = handle.bitmap.height
    const context = canvas.getContext('2d')
    if (context) { context.drawImage(handle.bitmap, 0, 0); canvas.dataset.posterPainted = 'true' }
    return () => handle.release()
  }, [src, credentials])
  return <canvas ref={ref} data-node-video-poster="true" aria-hidden="true" className={className} style={{ ...style, position: 'absolute', inset: 0, pointerEvents: 'none' }} />
}

export const DeferredNodeVideo = React.forwardRef<HTMLVideoElement, DeferredNodeVideoProps>(function DeferredNodeVideo({
  src,
  priority = false,
  placeholderClassName,
  className,
  onLoadedMetadata,
  onLoadedData,
  onError,
  ...props
}, forwardedRef: React.Ref<HTMLVideoElement>): React.JSX.Element {
  const media = useDeferredNodeMediaSrc({ src, kind: 'video', priority })
  const credentials = props.crossOrigin === 'use-credentials' ? 'include' : 'same-origin'
  const cachedPoster = canvasImageBitmapCache.hasCached(canvasVideoPosterKey(src), credentials)
  const setVideoRef = React.useCallback((element: HTMLVideoElement | null) => {
    if (!element) return
    const cleanup = typeof forwardedRef === 'function' ? forwardedRef(element) : undefined
    if (forwardedRef && typeof forwardedRef !== 'function') forwardedRef.current = element
    return () => {
      // StrictMode and ref changes can detach a ref while keeping the same video.
      // Check after the DOM commit so only removed nodes lose their decoder.
      queueMicrotask(() => releaseDetachedVideo(element))
      if (cleanup) cleanup()
      else if (typeof forwardedRef === 'function') forwardedRef(null)
      else if (forwardedRef) forwardedRef.current = null
    }
  }, [forwardedRef])

  return (
    <>
      {media.loading && !cachedPoster ? <DeferredNodeMediaPlaceholder ref={media.placeholderRef} className={placeholderClassName} /> : null}
      {media.loading && cachedPoster ? <div ref={media.placeholderRef} className="absolute inset-0 pointer-events-none"><CachedNodeVideoPoster src={src} credentials={credentials} className={className} style={props.style} /></div> : null}
      {media.deferredSrc ? (
        <video
          {...props}
          ref={setVideoRef}
          src={media.deferredSrc}
          className={cn(className, media.loading && 'opacity-0')}
          onLoadedMetadata={(event) => {
            requestVideoPosterFrame(event.currentTarget)
            onLoadedMetadata?.(event)
          }}
          onLoadedData={(event) => {
            // Do not remove the placeholder at `loadedmetadata`: at that point
            // Chromium can know the size while still having no frame to draw.
            media.markLoaded()
            void rememberCanvasVideoPoster(src, event.currentTarget, credentials)
            onLoadedData?.(event)
          }}
          onError={(event) => {
            media.markFailed()
            onError?.(event)
          }}
        />
      ) : null}
    </>
  )
})
