import { getInsertionViewport } from './insertionViewport'
import { resolveGroupInsertionDelta, type NodeBox } from './resolveInsertionPosition'
import { getDefaultCategoryForNodeKind } from '../model/generationCanvasTypes'

/** Resolve each visible category as a single block, preserving its internal layout. */
export function positionInsertionBatch<T extends NodeBox>(nodes: readonly T[], existing: readonly NodeBox[]): T[] {
  const categoryFor = (node: NodeBox) => node.categoryId || getDefaultCategoryForNodeKind(node.kind)
  const deltas = new Map<string, { x: number; y: number }>()
  for (const node of nodes) {
    const category = categoryFor(node)
    if (deltas.has(category)) continue
    deltas.set(category, resolveGroupInsertionDelta(
      nodes.filter(item => categoryFor(item) === category),
      existing.filter(item => (item.categoryId || 'shots') === category),
      { viewport: getInsertionViewport(category) },
    ))
  }
  return nodes.map(node => {
    const delta = deltas.get(categoryFor(node))!
    return { ...node, position: { x: node.position.x + delta.x, y: node.position.y + delta.y } }
  })
}
