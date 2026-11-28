import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import { selectionMediaType, selectionSquareLayout } from './selectionSquareLayout'
import { pushUndoSnapshot, getHistoryFlags } from '../events/canvasUndoJournal'
import { bumpPersistRevision } from './canvasGuards'
import { emitCanvasGesture } from '../events/canvasEventEmitter'

export const createSelectionTidyActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'tidySelectedNodes'>> = (set, get) => ({
  tidySelectedNodes: (nodeIds, mode) => {
    const state = get()
    const requested = new Set(nodeIds)
    const categoryId = state.nodes.find(node => requested.has(node.id))?.categoryId || 'shots'
    const nodes = state.nodes.filter(node => requested.has(node.id) && (node.categoryId || 'shots') === categoryId && !node.locked && selectionMediaType(node))
    const ids = new Set(nodes.map(node => node.id))
    const skipped = requested.size - nodes.length
    const obstacles = state.nodes.filter(node => !ids.has(node.id) && (node.categoryId || 'shots') === categoryId)
    const layout = selectionSquareLayout(nodes, mode, obstacles)
    if (!layout) return { count: nodes.length, skipped, changed: false, categoryId }
    const changed = nodes.filter(node => {
      const next = layout.positions.get(node.id)!
      return node.position.x !== next.x || node.position.y !== next.y
    })
    if (!changed.length) return { count: nodes.length, skipped, changed: false, categoryId, layout }
    pushUndoSnapshot(state)
    set(draft => {
      for (const node of draft.nodes) {
        const position = layout.positions.get(node.id)
        if (position) node.position = { ...position }
      }
      bumpPersistRevision(draft)
      Object.assign(draft, getHistoryFlags())
    })
    emitCanvasGesture(changed.map(node => ({
      type: 'canvas.node.moved' as const,
      payload: { nodeId: node.id, position: layout.positions.get(node.id)! },
    })))
    return { count: nodes.length, skipped, changed: true, categoryId, layout }
  },
})
