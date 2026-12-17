import { assetThumbnailCache } from '../../../media/assetThumbnailCache'
import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { canvasImageBitmapCache } from '../nodes/canvasImageBitmapCache'
import { canvasVideoPosterKey } from '../nodes/canvasVideoPoster'

const MAX_EDGE = 128

/** Use only existing previews. A provider can put the full remote original in thumbnailUrl. */
export function localNodeThumbnail(result: GenerationNodeResult, performancePreview?: string): string | undefined {
  const { url, type } = result
  const projectId = parseOxlycLocalAssetUrl(url)?.projectId
  const cached = url && projectId && (type === 'image' || type === 'video')
    ? assetThumbnailCache.peek(projectId, url, type) ?? assetThumbnailCache.peek(projectId, url, type, 'canvas')
    : undefined
  return [cached, performancePreview, result.thumbnailUrl].find(src =>
    src && src !== url && src !== result.providerUrl &&
    (/^(?:oxlyc-local:\/\/preview\/|blob:|data:image\/)/i.test(src) || parseOxlycLocalAssetUrl(src)))
}

function paint(canvas: HTMLCanvasElement, source: ImageBitmap | HTMLImageElement) {
  const width = 'naturalWidth' in source ? source.naturalWidth : source.width
  const height = 'naturalHeight' in source ? source.naturalHeight : source.height
  if (!width || !height) return false
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return true
}

/** Borrow pixels only for the draw call. A long conversation must not pin a large canvas bitmap. */
export function paintNodeThumbnail(canvas: HTMLCanvasElement, nodeId: string, result: GenerationNodeResult, preview?: string,
  sourceCard?: HTMLElement | null) {
  const { url, thumbnailUrl, type } = result
  const video = type === 'video'
  const keys = new Set([preview, thumbnailUrl, video && url ? canvasVideoPosterKey(url) : type === 'image' ? url : undefined])
  for (const key of keys) {
    if (!key) continue
    const handle = canvasImageBitmapCache.acquireCached(key, MAX_EDGE, 'same-origin', true)
      ?? (video ? canvasImageBitmapCache.acquireCached(key, MAX_EDGE, 'include', true) : null)
    if (!handle) continue
    try {
      if (paint(canvas, handle.bitmap)) return true
    } finally { handle.release() }
  }
  // Native <img> is also used when bitmap workers are unavailable. Draw only
  // the matching already-loaded image, never a neighbouring reference or sticker.
  if (sourceCard === null) return false
  const node = sourceCard ?? canvas.closest('.workbench-generation')?.querySelector(`.generation-canvas-v2-node[data-node-id="${CSS.escape(nodeId)}"]`)
  if (node) for (const image of node.querySelectorAll('img')) {
    if (image.complete && keys.has(image.getAttribute('src') || image.currentSrc) && paint(canvas, image)) return true
  }
  return false
}
