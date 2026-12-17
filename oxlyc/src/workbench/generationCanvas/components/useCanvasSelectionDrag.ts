import React from 'react'
import { getGroupDescendantNodeIds, groupLayoutLocks, groupMoveTargets } from '../model/groupHierarchy'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasState } from '../store/canvasStoreTypes'
import {
  applyCanvasEdgeDragPreview,
  applyCanvasDragPreview,
  clearCanvasEdgeDragPreview,
  clearCanvasDragPreview,
  collectCanvasEdgeDragPreviewTargets,
  collectCanvasDragPreviewTargets,
  type CanvasEdgeDragPreviewTarget,
  type CanvasDragPreviewTarget,
} from './canvasDragPreview'
import { setCanvasDragging } from './canvasDraggingFlag'

type Delta = { x: number; y: number }

type DragRecord = {
  origin: HTMLElement
  startClientX: number
  startClientY: number
  lastDelta: Delta
  moved: boolean
  nodeIds: Set<string>
  groupIds?: Set<string>
  previewTargets: CanvasDragPreviewTarget[]
  edgePreviewTargets: CanvasEdgeDragPreviewTarget[]
}

type GroupDragRecord = DragRecord & { groupId: string; groupIds: Set<string> }

type CanvasSelectionDragOptions = {
  readOnly: boolean
  selectedNodeCount: number
  zoomRef: React.MutableRefObject<number>
  captureHistory: GenerationCanvasState['captureHistory']
  commitPersistedChange: GenerationCanvasState['commitPersistedChange']
  moveGroupNodes: GenerationCanvasState['moveGroupNodes']
  moveSelectedNodes: GenerationCanvasState['moveSelectedNodes']
  selectNodes: GenerationCanvasState['selectNodes']
}

function descendantGroupIds(groupId: string, groups: GenerationCanvasState['groups']): Set<string> {
  const result = new Set([groupId])
  let changed = true
  while (changed) {
    changed = false
    for (const group of groups) {
      if (!group.parentGroupId || !result.has(group.parentGroupId) || result.has(group.id)) continue
      result.add(group.id)
      changed = true
    }
  }
  return result
}

function emptyDragRecord(event: React.PointerEvent<HTMLDivElement>, nodeIds: Set<string>): DragRecord {
  return {
    origin: event.currentTarget,
    startClientX: event.clientX,
    startClientY: event.clientY,
    lastDelta: { x: 0, y: 0 },
    moved: false,
    nodeIds,
    previewTargets: [],
    edgePreviewTargets: [],
  }
}

export function useCanvasSelectionDrag({
  readOnly,
  selectedNodeCount,
  zoomRef,
  captureHistory,
  commitPersistedChange,
  moveGroupNodes,
  moveSelectedNodes,
  selectNodes,
}: CanvasSelectionDragOptions): {
  handleGroupFramePointerDown: (event: React.PointerEvent<HTMLDivElement>, groupId: string) => void
  handleSelectionBoundsPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
} {
  const draggingGroupRef = React.useRef<GroupDragRecord | null>(null)
  const draggingSelectionRef = React.useRef<DragRecord | null>(null)
  const dragMoveFrameRef = React.useRef<number | null>(null)
  const pendingPreviewRef = React.useRef<{
    targets: CanvasDragPreviewTarget[]
    edgeTargets: CanvasEdgeDragPreviewTarget[]
    delta: Delta
  } | null>(null)

  const flushPendingDragPreview = React.useCallback(() => {
    dragMoveFrameRef.current = null
    const pending = pendingPreviewRef.current
    pendingPreviewRef.current = null
    if (pending) {
      applyCanvasDragPreview(pending.targets, pending.delta)
      applyCanvasEdgeDragPreview(pending.edgeTargets, pending.delta)
    }
  }, [])

  const scheduleDragPreview = React.useCallback((
    targets: CanvasDragPreviewTarget[],
    edgeTargets: CanvasEdgeDragPreviewTarget[],
    delta: Delta,
  ) => {
    pendingPreviewRef.current = { targets, edgeTargets, delta }
    if (dragMoveFrameRef.current !== null) return
    dragMoveFrameRef.current = window.requestAnimationFrame(flushPendingDragPreview)
  }, [flushPendingDragPreview])

  const flushScheduledDragPreview = React.useCallback(() => {
    if (dragMoveFrameRef.current !== null) window.cancelAnimationFrame(dragMoveFrameRef.current)
    flushPendingDragPreview()
  }, [flushPendingDragPreview])

  React.useEffect(() => () => {
    if (dragMoveFrameRef.current !== null) window.cancelAnimationFrame(dragMoveFrameRef.current)
    pendingPreviewRef.current = null
    const activeDrag = draggingGroupRef.current || draggingSelectionRef.current
    clearCanvasDragPreview(activeDrag?.previewTargets || [])
    clearCanvasEdgeDragPreview(activeDrag?.edgePreviewTargets || [])
    setCanvasDragging(activeDrag?.origin, false)
  }, [])

  React.useEffect(() => {
    if (readOnly) return undefined
    const beginPreview = (drag: DragRecord, groupIds?: Set<string>) => {
      if (!drag.moved) {
        captureHistory()
        drag.previewTargets = collectCanvasDragPreviewTargets(drag.origin, { nodeIds: drag.nodeIds, groupIds })
        drag.edgePreviewTargets = collectCanvasEdgeDragPreviewTargets(drag.origin, drag.nodeIds)
        setCanvasDragging(drag.origin, true)
        drag.moved = true
      }
    }
    const handleMove = (event: PointerEvent) => {
      const scale = zoomRef.current || 1
      const groupDrag = draggingGroupRef.current
      if (groupDrag) {
        const delta = {
          x: Math.round((event.clientX - groupDrag.startClientX) / scale),
          y: Math.round((event.clientY - groupDrag.startClientY) / scale),
        }
        if (delta.x === groupDrag.lastDelta.x && delta.y === groupDrag.lastDelta.y) return
        beginPreview(groupDrag, groupDrag.groupIds)
        groupDrag.lastDelta = delta
        scheduleDragPreview(groupDrag.previewTargets, groupDrag.edgePreviewTargets, delta)
        return
      }
      const selectionDrag = draggingSelectionRef.current
      if (!selectionDrag) return
      const delta = {
        x: Math.round((event.clientX - selectionDrag.startClientX) / scale),
        y: Math.round((event.clientY - selectionDrag.startClientY) / scale),
      }
      if (delta.x === selectionDrag.lastDelta.x && delta.y === selectionDrag.lastDelta.y) return
      beginPreview(selectionDrag, selectionDrag.groupIds)
      selectionDrag.lastDelta = delta
      scheduleDragPreview(selectionDrag.previewTargets, selectionDrag.edgePreviewTargets, delta)
    }
    const handleUp = () => {
      const groupDrag = draggingGroupRef.current
      const selectionDrag = draggingSelectionRef.current
      const activeDrag = groupDrag || selectionDrag
      if (!activeDrag) return
      flushScheduledDragPreview()
      if (groupDrag?.moved) {
        moveGroupNodes(groupDrag.groupId, groupDrag.lastDelta, { persist: false })
      } else if (selectionDrag?.moved) {
        moveSelectedNodes(selectionDrag.lastDelta, { persist: false })
      }
      clearCanvasDragPreview(activeDrag.previewTargets)
      clearCanvasEdgeDragPreview(activeDrag.edgePreviewTargets)
      setCanvasDragging(activeDrag.origin, false)
      draggingGroupRef.current = null
      draggingSelectionRef.current = null
      if (activeDrag.moved) commitPersistedChange()
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('blur', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('blur', handleUp)
    }
  }, [
    captureHistory,
    commitPersistedChange,
    flushScheduledDragPreview,
    moveGroupNodes,
    moveSelectedNodes,
    readOnly,
    scheduleDragPreview,
    zoomRef,
  ])

  const handleGroupFramePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>, groupId: string) => {
    if (readOnly || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const state = useGenerationCanvasStore.getState()
    groupId = groupLayoutLocks(state).byGroup.get(groupId)?.id ?? groupId
    const group = state.groups.find((candidate) => candidate.id === groupId)
    let memberIds: string[] = []
    let groupIds = new Set<string>()
    if (group) {
      const groupNodeIds = new Set(getGroupDescendantNodeIds(group.id, state.groups))
      memberIds = state.nodes
        .filter((node) => groupNodeIds.has(node.id) && (node.categoryId || 'shots') === group.categoryId)
        .map((node) => node.id)
      groupIds = descendantGroupIds(group.id, state.groups)
      if (memberIds.length) selectNodes(memberIds)
    }
    draggingGroupRef.current = { groupId, groupIds, ...emptyDragRecord(event, new Set(memberIds)) }
  }, [readOnly, selectNodes])

  const handleSelectionBoundsPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (readOnly || event.button !== 0 || selectedNodeCount < 2) return
    event.preventDefault()
    event.stopPropagation()
    const state = useGenerationCanvasStore.getState()
    const { nodeIds, groupIds } = groupMoveTargets(state, state.selectedNodeIds)
    draggingSelectionRef.current = { ...emptyDragRecord(event, nodeIds), groupIds }
  }, [readOnly, selectedNodeCount])

  return { handleGroupFramePointerDown, handleSelectionBoundsPointerDown }
}
