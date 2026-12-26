import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import {
  MAX_NODE_HEIGHT, MAX_NODE_WIDTH, mediaFrameSize, mediaResultRatio, readFiniteNumber, readNodeAspectRatio,
} from '../../../../electron/shared/canvasMediaGeometry'
import { isCardRenderKind, resolveNodeRenderKind } from './resolveRenderKind'

export {
  defaultMediaSize, mediaResultRatio, readFiniteNumber, MIN_NODE_WIDTH, MAX_NODE_WIDTH, MIN_NODE_HEIGHT, MAX_NODE_HEIGHT,
} from '../../../../electron/shared/canvasMediaGeometry'

type Presentation = Pick<GenerationCanvasNode, 'kind' | 'meta' | 'renderKind' | 'categoryId'>

export type MediaGeometryNode = Presentation & Pick<GenerationCanvasNode, 'size'> & {
  result?: Pick<GenerationNodeResult, 'type' | 'url' | 'width' | 'height'>
}

export const MEDIA_CARD_WIDTH = { 'character-card': 200, 'prop-card': 200, 'scene-card': 320 } as const
// Existing tidy layouts have a 312-unit column pitch for 200-wide cards.
// Keep a 24-unit gutter even with a row of landscape cards.
const LANDSCAPE_CARD_MAX_WIDTH = 288

/** A card keeps its short edge as it turns sideways, up to the compact layout limit. */
export function cardPreviewSize(node: MediaGeometryNode, targetRatio?: number) {
  const kind = resolveNodeRenderKind(node)
  if (kind !== 'character-card' && kind !== 'prop-card' && kind !== 'scene-card') return
  const ratio = targetRatio ?? (node.result?.url ? mediaResultRatio(node) : null) ?? readNodeAspectRatio(node)
  if (!ratio || !Number.isFinite(ratio) || ratio <= 0) return

  const base = MEDIA_CARD_WIDTH[kind]
  const manual = node.meta?.userResized === true && readFiniteNumber(node.size?.width)
  const preferred = manual || (kind === 'scene-card' ? base : Math.min(LANDSCAPE_CARD_MAX_WIDTH, base * Math.max(1, ratio)))
  const width = Math.min(preferred, MAX_NODE_WIDTH, MAX_NODE_HEIGHT * ratio)
  return { width, height: width / ratio }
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

/** Existing media owns its frame. Its next generation settings must not reshape it. */
export function automaticMediaSize(node: MediaGeometryNode) {
  const { meta } = node
  const resizedTile = node.kind === 'image' && meta?.userResized === true && isGridSplitImage(meta)
  if (!isMediaPreview(node) && !resizedTile) return
  return mediaFrameSize(node)
}

/** Same measured frame for rendering, selection, placement and connection anchors. */
export function mediaPreviewSize(node: MediaGeometryNode) {
  return automaticMediaSize(node) ?? cardPreviewSize(node)
}
