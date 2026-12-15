import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import { getCanvasLayoutProtection } from '../../../../electron/shared/canvasWorkflowLayout'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import { getGroupDescendantNodeIds } from '../model/groupHierarchy'
import { canvasLayoutMetrics } from './canvasLayoutMetrics'
import { selectionMediaType, selectionSquareLayout } from './selectionSquareLayout'

export const createSelectionTidyActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'tidySelectedNodes'>> = (_set, get) => ({
  tidySelectedNodes: (nodeIds, mode) => {
    const state = get()
    const requested = new Set(nodeIds)
    const categoryId = state.nodes.find(node => requested.has(node.id))?.categoryId || 'shots'
    const categoryNodes = state.nodes.filter(node => (node.categoryId || 'shots') === categoryId)
    const groups = state.groups.filter(group => group.categoryId === categoryId)
    const capabilityLayout = canvasLayoutMetrics(categoryNodes)
    const protectedIds = getCanvasLayoutProtection({ nodes: categoryNodes, edges: state.edges, groups, capabilityLayout })
    const nodes = categoryNodes.filter(node => requested.has(node.id) && !protectedIds.has(node.id) && selectionMediaType(node))
    const ids = new Set(nodes.map(node => node.id))
    const skipped = requested.size - nodes.length
    const protectedCount = [...requested].filter(id => protectedIds.has(id)).length
    const result = { count: nodes.length, skipped, protectedCount, changed: false, categoryId }
    if (nodes.length < 2) return result
    const obstacles = categoryNodes.filter(node => !ids.has(node.id))
    // Do not pack selected nodes into the empty space inside an unrelated group.
    const frames = getCanvasGroupBoxes(groups, obstacles)
      .filter(box => !getGroupDescendantNodeIds(box.group.id, groups).some(id => ids.has(id)))
      .map(({ left: x, top: y, width, height }) => ({ x, y, width, height }))
    const layout = selectionSquareLayout(nodes, mode, obstacles, capabilityLayout.sizes, frames)
    if (!layout) return result
    state.applyLayoutPositions(layout.positions)
    return { ...result, changed: get().persistRevision !== state.persistRevision, layout }
  },
})
