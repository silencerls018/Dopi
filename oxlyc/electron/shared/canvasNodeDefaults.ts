export const CATEGORY_IDS = ['shots', 'cast', 'scene', 'prop', 'audio'] as const
export type BuiltinCanvasCategoryId = (typeof CATEGORY_IDS)[number]

/** Interactive and background creation must put a new node in the same category. */
export function getDefaultCategoryForNodeKind(kind: string): BuiltinCanvasCategoryId {
  switch (kind) {
    case 'character':
      return 'cast'
    case 'scene':
    case 'panorama':
    case 'scene3d':
    case 'model3d':
      return 'scene'
    case 'audio':
      return 'audio'
    default:
      return 'shots'
  }
}

const SHOT_NUMBERED_KINDS = new Set(['image', 'video', 'shot', 'keyframe'])

/** Reference sheets never take a number. A first frame shares its video's number. */
export function isShotNumberedNode(node: {
  kind: string
  categoryId?: string
  meta?: Record<string, unknown>
}): boolean {
  return (node.categoryId ?? 'shots') === 'shots' && SHOT_NUMBERED_KINDS.has(node.kind)
    && node.meta?.referenceSheet !== true && node.meta?.storyboardKeyframe !== true
}

/** Number once, on creation or entry into the storyboard. Moving a shot never renumbers it. */
export function nextShotIndex(nodes: readonly { shotIndex?: number }[]): number {
  let max = 0
  for (const node of nodes) {
    if (typeof node.shotIndex === 'number' && node.shotIndex > max) max = node.shotIndex
  }
  return max + 1
}
