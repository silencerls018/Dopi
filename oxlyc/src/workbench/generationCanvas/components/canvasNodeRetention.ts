import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from './generationCanvasGeometry'

export const NODE_RETENTION_MS = 4000
export const NODE_RETENTION_LIMIT = 24

/** Keep only recently departed, nearby nodes. Never retain deleted nodes or
 * expand the compositor layer across a large camera jump. */
export function retainCanvasNodes(input: {
  nodes: GenerationCanvasNode[]; visible: GenerationCanvasNode[]
  lookup?: Map<string, { node: GenerationCanvasNode; order: number }>
  previous: ReadonlyMap<string, number>; now: number
  zoom: number; offset: { x: number; y: number }; stageSize: { width: number; height: number }
}): { nodes: GenerationCanvasNode[]; deadlines: Map<string, number>; nextExpiry: number | null } {
  const { nodes, visible, previous, now, zoom, offset, stageSize } = input
  const deadlines = new Map(visible.map((node) => [node.id, Infinity]))
  const lookup = input.lookup ?? new Map(nodes.map((node, order) => [node.id, { node, order }]))
  const retained: Array<{ node: GenerationCanvasNode; expires: number }> = []
  if (stageSize.width > 0 && stageSize.height > 0) for (const [id, deadline] of previous) {
    if (deadlines.has(id)) continue
    const node = lookup.get(id)?.node
    const expires = deadline === Infinity ? now + NODE_RETENTION_MS : deadline
    if (!node || expires <= now) continue
    const size = getNodeSize(node)
    const x = node.position.x * zoom + offset.x
    const y = node.position.y * zoom + offset.y
    if (x > stageSize.width + 960 || y > stageSize.height + 960 || x + size.width * zoom < -960 || y + size.height * zoom < -960) continue
    retained.push({ node, expires })
  }
  retained.sort((a, b) => b.expires - a.expires)
  const kept = retained.slice(0, NODE_RETENTION_LIMIT)
  for (const { node, expires } of kept) deadlines.set(node.id, expires)
  // Stable document order preserves stacking when nodes leave and re-enter.
  return { nodes: kept.length ? [...visible, ...kept.map((entry) => entry.node)].sort((a, b) => lookup.get(a.id)!.order - lookup.get(b.id)!.order) : visible,
    deadlines, nextExpiry: kept.length ? Math.min(...kept.map((entry) => entry.expires)) : null }
}
