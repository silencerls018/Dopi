import { planCanvasInsertion } from '../../../../electron/shared/canvasWorkflowLayout'
import { CANVAS_COLUMN_GAP } from '../../../../electron/shared/canvasInsertionGeometry'
import { getDefaultCategoryForNodeKind, type CanvasGenerationDefaults, type GenerationCanvasNode, type NodeGroup } from '../model/generationCanvasTypes'
import { isImageLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { isCategoryId } from './canvasGuards'
import { canvasLayoutSize } from './canvasLayoutMetrics'
import { getInsertionViewport } from './insertionViewport'
import { automaticMediaSize } from '../nodes/mediaPreviewSize'
import { newNodeGenerationMeta } from '../nodes/composerModelSelection'

type Draft = Pick<GenerationCanvasNode, 'kind' | 'size' | 'categoryId' | 'renderKind' | 'prompt' | 'meta' | 'groupId' | 'shotIndex'> & {
  id?: string
  result?: Pick<NonNullable<GenerationCanvasNode['result']>, 'type' | 'url' | 'width' | 'height'>
}

export function canvasDraftAnchor(parent: GenerationCanvasNode) {
  return { x: parent.position.x + canvasLayoutSize(parent).width + CANVAS_COLUMN_GAP, y: parent.position.y }
}

/** The agent must measure exactly the defaults addNode will actually store. */
export function resolveCanvasDraft(input: Draft, defaults: CanvasGenerationDefaults) {
  const categoryId = isCategoryId(input.categoryId) ? input.categoryId : getDefaultCategoryForNodeKind(input.kind)
  const executionDefaults = input.kind === 'video' ? defaults.video : isImageLikeGenerationNodeKind(input.kind) ? defaults.image : undefined
  const explicit = input.meta?.modelKey || input.meta?.videoModel || input.meta?.imageModel
  const supplied = explicit ? input.meta : { ...executionDefaults, ...input.meta }
  const meta = explicit || input.result || executionDefaults ? supplied : newNodeGenerationMeta(input, supplied ?? {})
  const size = automaticMediaSize({ kind: input.kind, renderKind: input.renderKind, categoryId, meta }) ?? input.size
  return { categoryId, executionDefaults, meta, size }
}

/** Pure planning with the same measured dimensions used by the Tidy action.
 * Return coordinates in caller order, even if links reorder the visual flow. */
export function layoutCanvasDrafts(drafts: readonly Draft[], existing: readonly GenerationCanvasNode[], options: {
  anchor?: { x: number; y: number }
  groups?: readonly NodeGroup[]
  edges?: readonly { source: string; target: string }[]
  useViewport?: boolean
} = {}) {
  if (!drafts.length) return []
  const taken = new Set(existing.map(n => n.id))
  const incoming = drafts.map((draft, i) => {
    let id = draft.id || 'draft-' + i
    while (taken.has(id)) id = '_' + id
    taken.add(id)
    return { ...draft, id, categoryId: draft.categoryId || getDefaultCategoryForNodeKind(draft.kind),
      position: { x: 0, y: 0 }, result: draft.result && { id, createdAt: 0, ...draft.result } }
  })
  const categories = new Set(incoming.map(n => n.categoryId))
  const nodes = [...existing.filter(n => categories.has(n.categoryId || 'shots')), ...incoming]
  const sizes = Object.fromEntries(nodes.map(n => [n.id, canvasLayoutSize(n)]))
  const points = planCanvasInsertion({
    nodes, edges: options.edges ?? [], groups: options.groups, capabilityLayout: { sizes, busyNodeIds: [] },
  }, new Set(incoming.map(n => n.id)), {
    anchor: options.anchor, viewport: options.useViewport === false ? undefined : getInsertionViewport,
  })
  return incoming.map(n => points.get(n.id)!)
}
