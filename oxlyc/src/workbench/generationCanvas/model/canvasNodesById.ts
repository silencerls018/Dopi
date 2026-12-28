import type { GenerationCanvasNode } from './generationCanvasTypes'

const indexes = new WeakMap<readonly GenerationCanvasNode[], ReadonlyMap<string, GenerationCanvasNode>>()

/** One lookup table per immutable graph snapshot, shared across mounted cards.
 * Only pass published store arrays here, never mutable drafts. */
export function canvasNodesById(nodes: readonly GenerationCanvasNode[]): ReadonlyMap<string, GenerationCanvasNode> {
  const existing = indexes.get(nodes)
  if (existing) return existing
  const index = new Map<string, GenerationCanvasNode>()
  for (const node of nodes) index.set(node.id, node)
  indexes.set(nodes, index)
  return index
}
