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

export function defaultMediaSize(ratio: number) {
  const width = Math.min(MAX_NODE_WIDTH, MAX_NODE_HEIGHT * ratio,
    Math.max(MIN_NODE_WIDTH, MIN_NODE_HEIGHT * ratio, Math.sqrt(PREVIEW_AREA * ratio)))
  return { width, height: width / ratio }
}

type Presentation = Pick<GenerationCanvasNode, 'kind' | 'meta' | 'renderKind' | 'categoryId'>

export type MediaGeometryNode = Presentation & {
  result?: Pick<GenerationNodeResult, 'type' | 'url' | 'width' | 'height'>
}

export function isGridSplitImage(meta?: GenerationCanvasNode['meta']): boolean {
  return typeof meta?.source === 'string' && meta.source.startsWith('image-grid-split-')
}

export function usesDefaultMediaSize(node: Presentation) {
  if (node.meta?.userResized === true || isGridSplitImage(node.meta) || node.meta?.localProcessor === 'video-depth') return false
  if (node.kind === 'asset') return true
  return (node.kind === 'image' || node.kind === 'video' || node.kind === 'keyframe') &&
    !isCardRenderKind(resolveNodeRenderKind(node))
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

/** Existing media owns its frame. Its next generation settings must not reshape it. */
export function automaticMediaSize(node: MediaGeometryNode) {
  if (!usesDefaultMediaSize(node)) return
  const { result, meta } = node
  let ratio: number | null
  if (result?.url || node.kind === 'asset') {
    if (result && result.type !== 'image' && result.type !== 'video') return
    const video = result?.type === 'video'
    ratio = (video ? dimensionsRatio(meta?.videoWidth, meta?.videoHeight) : dimensionsRatio(meta?.imageWidth, meta?.imageHeight))
      ?? readFiniteNumber(video ? meta?.videoAspectRatio : meta?.imageAspectRatio)
      ?? dimensionsRatio(result?.width, result?.height)
  } else {
    ratio = readNodeAspectRatio(node)
  }
  return ratio && ratio > 0 && Number.isFinite(ratio) ? defaultMediaSize(ratio) : undefined
}
