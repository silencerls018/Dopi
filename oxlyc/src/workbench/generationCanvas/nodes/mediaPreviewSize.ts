import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { readNodeAspectRatio } from './aspectRatio'
import { isCardRenderKind, resolveNodeRenderKind } from './resolveRenderKind'

export const MIN_NODE_WIDTH = 240
export const MAX_NODE_WIDTH = 680
export const MIN_NODE_HEIGHT = 120
export const MAX_NODE_HEIGHT = 520

// Use the existing full-height 9:16 preview as the area reference. Switching
// ratios never feeds a previously rounded or constrained size into the next one.
const PREVIEW_AREA = MAX_NODE_HEIGHT ** 2 * 9 / 16

export function defaultMediaSize(ratio: number, preferredWidth = Math.sqrt(PREVIEW_AREA * ratio)) {
  const width = Math.min(MAX_NODE_WIDTH, MAX_NODE_HEIGHT * ratio,
    Math.max(MIN_NODE_WIDTH, MIN_NODE_HEIGHT * ratio, preferredWidth))
  return { width, height: width / ratio }
}

type Presentation = Pick<GenerationCanvasNode, 'kind' | 'meta' | 'renderKind' | 'categoryId'>

export type MediaGeometryNode = Presentation & Pick<GenerationCanvasNode, 'size'> & {
  result?: Pick<GenerationNodeResult, 'type' | 'url' | 'width' | 'height'>
}

export function isGridSplitImage(meta?: GenerationCanvasNode['meta']): boolean {
  return typeof meta?.source === 'string' && meta.source.startsWith('image-grid-split-')
}

function isMediaPreview(node: Presentation) {
  if (isGridSplitImage(node.meta) || node.meta?.localProcessor === 'video-depth') return false
  if (node.kind === 'asset') return true
  return (node.kind === 'image' || node.kind === 'video' || node.kind === 'keyframe') &&
    !isCardRenderKind(resolveNodeRenderKind(node))
}

export function usesDefaultMediaSize(node: Presentation) {
  return node.meta?.userResized !== true && isMediaPreview(node)
}

export function readFiniteNumber(value: unknown): number | null {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : null
}

function dimensionsRatio(width: unknown, height: unknown) {
  const w = readFiniteNumber(width)
  const h = readFiniteNumber(height)
  return w && h ? w / h : null
}

/** A new result or a restored history entry can precede the next decode.
 * Its own dimensions take precedence over measurements of the previous image. */
export function mediaResultRatio({ result, meta }: Pick<MediaGeometryNode, 'result' | 'meta'>) {
  if (result && result.type !== 'image' && result.type !== 'video') return null
  const video = result?.type === 'video'
  const ratio = dimensionsRatio(result?.width, result?.height)
    ?? (video ? dimensionsRatio(meta?.videoWidth, meta?.videoHeight) : dimensionsRatio(meta?.imageWidth, meta?.imageHeight))
    ?? readFiniteNumber(video ? meta?.videoAspectRatio : meta?.imageAspectRatio)
  return readFiniteNumber(ratio)
}

/** Existing media owns its frame. Its next generation settings must not reshape it. */
export function automaticMediaSize(node: MediaGeometryNode) {
  const { result, meta } = node
  const resizedTile = node.kind === 'image' && meta?.userResized === true && isGridSplitImage(meta)
  if (!isMediaPreview(node) && !resizedTile) return
  if (result?.url || node.kind === 'asset') {
    const ratio = mediaResultRatio(node)
    if (!ratio) return
    // Keep the manually chosen scale and fit both axes to the current media.
    if (meta?.userResized === true) {
      const width = readFiniteNumber(node.size?.width)
      return result?.url && width ? defaultMediaSize(ratio, width) : undefined
    }
    return defaultMediaSize(ratio)
  }
  if (meta?.userResized === true) return
  const ratio = readNodeAspectRatio(node)
  return ratio && ratio > 0 && Number.isFinite(ratio) ? defaultMediaSize(ratio) : undefined
}
