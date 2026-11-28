import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

export function resolveNodeVisualTagMenuTargetIds(input: {
  nodeId?: string
  nodeIds?: readonly string[]
  nodes: readonly Pick<GenerationCanvasNode, 'id'>[]
  selectedNodeIds: readonly string[]
}): string[] {
  const requested = input.nodeIds
    ?? (input.nodeId && input.selectedNodeIds.length > 1 && input.selectedNodeIds.includes(input.nodeId)
      ? input.selectedNodeIds
      : input.nodeId ? [input.nodeId] : [])
  const existing = new Set(input.nodes.map((node) => node.id))
  return Array.from(new Set(requested)).filter((id) => existing.has(id))
}
