import type { GenerationCanvasEdge } from '../model/generationCanvasTypes'

// Scan the edges crossing a fixed boundary. Expanding the boundary during a
// pass would let edge order decide how many hops the selection reaches.
function addNeighbors(
  edges: readonly GenerationCanvasEdge[],
  boundary: ReadonlySet<string>,
  result: Set<string>,
) {
  for (const { source, target } of edges) {
    const from = boundary.has(source)
    const to = boundary.has(target)
    if (from !== to) result.add(from ? target : source)
  }
}

export function canvasSelectionHops(
  edges: readonly GenerationCanvasEdge[],
  selected: ReadonlySet<string>,
  showFocusDepth: boolean,
) {
  const highlightedNodeIds = new Set(selected)
  const secondHopNodeIds = new Set<string>()
  if (selected.size) addNeighbors(edges, selected, highlightedNodeIds)
  if (showFocusDepth && highlightedNodeIds.size > selected.size) {
    addNeighbors(edges, highlightedNodeIds, secondHopNodeIds)
  }
  return { highlightedNodeIds, secondHopNodeIds }
}
