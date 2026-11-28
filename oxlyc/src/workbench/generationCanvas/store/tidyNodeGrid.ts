import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

type GridNode = Pick<GenerationCanvasNode, 'id' | 'kind' | 'size' | 'meta' | 'prompt' | 'categoryId' | 'renderKind'>

/** Shared packing for whole-canvas and selected-node tidy. Footprints include spacing. */
export function tidyNodeGrid(nodes: readonly GridNode[], maxWidth: number, maxColumns = Infinity) {
  const positions = new Map<string, { x: number; y: number }>()
  let x = 0
  let y = 0
  let rowHeight = 0
  let column = 0
  let width = 0
  for (const node of nodes) {
    const size = getGenerationNodeFootprintSize(node.kind, node.size, node)
    if (column > 0 && (x + size.width > maxWidth || column >= maxColumns)) {
      x = 0
      y += rowHeight
      rowHeight = 0
      column = 0
    }
    positions.set(node.id, { x, y })
    x += size.width
    width = Math.max(width, x)
    rowHeight = Math.max(rowHeight, size.height)
    column += 1
  }
  return { positions, width, height: y + rowHeight }
}
