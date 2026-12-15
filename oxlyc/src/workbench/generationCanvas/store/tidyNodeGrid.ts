import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { packCanvasGrid } from '../../../../electron/shared/canvasInsertionGeometry'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

type GridNode = Pick<GenerationCanvasNode, 'id' | 'kind' | 'size' | 'meta' | 'prompt' | 'categoryId' | 'renderKind'>

/** Shared packing for whole-canvas and selected-node tidy. Footprints include spacing. */
export function tidyNodeGrid(nodes: readonly GridNode[], maxWidth: number, maxColumns = Infinity) {
  return packCanvasGrid(nodes, maxWidth, maxColumns, node => getGenerationNodeFootprintSize(node.kind, node.size, node))
}
