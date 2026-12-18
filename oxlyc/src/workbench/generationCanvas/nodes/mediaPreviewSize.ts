import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { mediaFrameSize } from '../../../../electron/shared/canvasMediaGeometry'
import { isCardRenderKind, resolveNodeRenderKind } from './resolveRenderKind'

export {
  defaultMediaSize, mediaResultRatio, readFiniteNumber, MIN_NODE_WIDTH, MAX_NODE_WIDTH, MIN_NODE_HEIGHT, MAX_NODE_HEIGHT,
} from '../../../../electron/shared/canvasMediaGeometry'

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

/** Existing media owns its frame. Its next generation settings must not reshape it. */
export function automaticMediaSize(node: MediaGeometryNode) {
  const { meta } = node
  const resizedTile = node.kind === 'image' && meta?.userResized === true && isGridSplitImage(meta)
  if (!isMediaPreview(node) && !resizedTile) return
  return mediaFrameSize(node)
}
