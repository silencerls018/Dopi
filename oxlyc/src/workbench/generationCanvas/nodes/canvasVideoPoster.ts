import { canvasImageBitmapCache } from './canvasImageBitmapCache'

export const CANVAS_VIDEO_POSTER_WIDTH = 384
export const canvasVideoPosterKey = (src: string) => `oxlyc-canvas-video-poster:${src}`
const pending = new Map<string, Promise<void>>()

/** Capture an already decoded frame, without reading the video file again. */
export function rememberCanvasVideoPoster(src: string, video: HTMLVideoElement, credentials: RequestCredentials = 'same-origin'): Promise<void> {
  const url = canvasVideoPosterKey(src)
  if (canvasImageBitmapCache.hasCached(url, credentials) || !video.videoWidth || !video.videoHeight || video.readyState < 2 || typeof createImageBitmap !== 'function') return Promise.resolve()
  const generation = canvasImageBitmapCache.generation()
  const key = JSON.stringify([src, credentials, generation])
  const existing = pending.get(key)
  if (existing) return existing
  const scale = Math.min(1, CANVAS_VIDEO_POSTER_WIDTH / video.videoWidth, CANVAS_VIDEO_POSTER_WIDTH / video.videoHeight)
  const naturalWidth = video.videoWidth, naturalHeight = video.videoHeight
  // Snapshot synchronously: downstream playback guards may seek immediately
  // after loadeddata and make the video unavailable by the next microtask.
  const snapshot = document.createElement('canvas')
  snapshot.width = Math.max(1, Math.round(naturalWidth * scale))
  snapshot.height = Math.max(1, Math.round(naturalHeight * scale))
  try {
    const context = snapshot.getContext('2d')
    if (!context) return Promise.resolve()
    context.drawImage(video, 0, 0, snapshot.width, snapshot.height)
  } catch { return Promise.resolve() }
  const task = Promise.resolve().then(() => createImageBitmap(snapshot)).then((bitmap) => {
    canvasImageBitmapCache.remember(url, CANVAS_VIDEO_POSTER_WIDTH, { bitmap, naturalWidth, naturalHeight }, credentials, generation)
  }).catch(() => {
    // Unsupported or cross-origin video keeps the existing first-frame path.
  }).finally(() => { pending.delete(key); snapshot.width = 1; snapshot.height = 1 })
  pending.set(key, task)
  return task
}
