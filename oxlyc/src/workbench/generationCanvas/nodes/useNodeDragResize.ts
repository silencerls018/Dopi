// BaseGenerationNode 的拖拽 + 缩放交互（rAF 批处理 / 指针捕获 / 拖到时间轴 / 八向缩放）。
// 从 BaseGenerationNode.tsx 抽出为 hook；返回 4 个指针 handler。
//
// 拖动态只在**跨过拖拽阈值那一刻**升起（不是按下就升）：短按仍是点击，浮层不该闪一下。
// 升的是画布级标志（setCanvasDragging → stage 上一个 DOM 属性），拖任何节点都让**全部**节点的
// 工具条/提示词面板隐身（2026-08-08 起要求，2026-08-09 扩到全画布：拖 B 的时候 A 的面板也不该杵着）。
// 不进 React：可见性是 CSS 的事，位移本身仍走 ref + rAF。
import React from 'react'
import { watchPendingNodePointer, type NodePointerSample } from './pendingNodePointer'
import { DRAG_ISOLATION_TRIAL } from '../components/dragIsolationTrial'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { setCanvasDragging } from '../components/canvasDraggingFlag'
import { createPetHandoff } from '../components/pet/petHandoff'
import { useCanvasEdgeAutoPan } from '../components/CanvasEdgeAutoPan'
import {
  applyCanvasEdgeDragPreview,
  applyCanvasDragPreview,
  clearCanvasEdgeDragPreview,
  clearCanvasDragPreview,
  collectCanvasEdgeDragPreviewTargets,
  collectNodeDragPreviewTargets,
  type CanvasEdgeDragPreviewTarget,
  type CanvasDragPreviewTarget,
} from '../components/canvasDragPreview'
import {
  clampNumber,
  MAX_NODE_HEIGHT,
  MAX_NODE_WIDTH,
  MIN_NODE_HEIGHT,
  MIN_NODE_WIDTH,
  type NodeSizeBounds,
  type ResizeDirection,
} from './nodeSizing'

type StoreUpdate = (nodeId: string, patch: Partial<GenerationCanvasNode>, options?: { persist?: boolean }) => void

type UseNodeDragResizeArgs = {
  node: GenerationCanvasNode
  selected: boolean
  readOnly: boolean
  isMultiSelectActive: boolean
  sizeBounds: NodeSizeBounds
  visualSize: { width: number; height: number }
  selectNode: (nodeId: string, additive?: boolean) => void
  captureHistory: () => void
  moveNode: (
    nodeId: string,
    position: { x: number; y: number },
    options?: { persist?: boolean; emit?: boolean },
  ) => void
  moveSelectedNodes: (delta: { x: number; y: number }, options?: { persist?: boolean; emit?: boolean }) => void
  updateNode: StoreUpdate
  commitPersistedChange: () => void
}

export function useNodeDragResize({
  node,
  selected,
  readOnly,
  isMultiSelectActive,
  sizeBounds,
  visualSize,
  selectNode,
  captureHistory,
  moveNode,
  moveSelectedNodes,
  updateNode,
  commitPersistedChange,
}: UseNodeDragResizeArgs) {
  const edgeAutoPan = useCanvasEdgeAutoPan()
  const pendingPointerCleanup = React.useRef<(() => void) | null>(null)
  const dragStartRef = React.useRef<{
    pointerId: number
    origin: HTMLElement
    stage?: Element | null
    additive: boolean
    handoff?: ReturnType<typeof createPetHandoff>
    priorSelection: readonly string[]
    pointerX: number
    pointerY: number
    x: number
    y: number
    lastDeltaX: number
    lastDeltaY: number
    lastClientX: number
    lastClientY: number
    multi: boolean
    collapseSelectionOnClick: boolean
    dragging: boolean
    previewTargets: CanvasDragPreviewTarget[]
    edgePreviewTargets: CanvasEdgeDragPreviewTarget[]
  } | null>(null)
  const resizeStartRef = React.useRef<{
    pointerX: number
    pointerY: number
    x: number
    y: number
    width: number
    height: number
    direction: ResizeDirection
  } | null>(null)
  const moveFrameRef = React.useRef<number | null>(null)
  const resizeFrameRef = React.useRef<number | null>(null)
  const pendingDragDeltaRef = React.useRef<{
    x: number
    y: number
  } | null>(null)
  const pendingResizePatchRef = React.useRef<Partial<GenerationCanvasNode> | null>(null)

  const flushPendingMove = React.useCallback(() => {
    moveFrameRef.current = null
    const delta = pendingDragDeltaRef.current
    pendingDragDeltaRef.current = null
    const dragStart = dragStartRef.current
    if (!delta || !dragStart?.dragging) return
    applyCanvasDragPreview(dragStart.previewTargets, delta)
    applyCanvasEdgeDragPreview(dragStart.edgePreviewTargets, delta)
  }, [])

  const emitDragSettled = React.useCallback(
    (multi: boolean) => {
      const state = useGenerationCanvasStore.getState()
      const selectedIds = new Set(state.selectedNodeIds)
      const movedEvents = state.nodes
        .filter((candidate) => (multi ? selectedIds.has(candidate.id) : candidate.id === node.id))
        .map((candidate) => ({
          type: 'canvas.node.moved' as const,
          payload: { nodeId: candidate.id, position: candidate.position },
        }))
      if (movedEvents.length) emitCanvasGesture(movedEvents)
    },
    [node.id],
  )

  const requestMoveFrame = React.useCallback(() => {
    if (moveFrameRef.current !== null) return
    moveFrameRef.current = window.requestAnimationFrame(flushPendingMove)
  }, [flushPendingMove])

  const scheduleDragPreview = React.useCallback(
    (delta: { x: number; y: number }) => {
      pendingDragDeltaRef.current = delta
      requestMoveFrame()
    },
    [requestMoveFrame],
  )

  const handleEdgePan = React.useCallback((screenDelta: { x: number; y: number }) => {
    const dragStart = dragStartRef.current
    if (!dragStart?.dragging) return
    // Compensate for viewport movement so the node remains under the native system cursor.
    dragStart.pointerX += screenDelta.x
    dragStart.pointerY += screenDelta.y
    const zoom = useGenerationCanvasStore.getState().canvasZoom || 1
    const deltaX = Math.round((dragStart.lastClientX - dragStart.pointerX) / zoom)
    const deltaY = Math.round((dragStart.lastClientY - dragStart.pointerY) / zoom)
    dragStart.lastDeltaX = deltaX
    dragStart.lastDeltaY = deltaY
    scheduleDragPreview({ x: deltaX, y: deltaY })
  }, [scheduleDragPreview])

  const flushScheduledMove = React.useCallback(() => {
    if (moveFrameRef.current !== null) {
      window.cancelAnimationFrame(moveFrameRef.current)
    }
    flushPendingMove()
  }, [flushPendingMove])

  const flushPendingResize = React.useCallback(() => {
    resizeFrameRef.current = null
    const patch = pendingResizePatchRef.current
    pendingResizePatchRef.current = null
    if (!patch || !resizeStartRef.current) return
    updateNode(node.id, patch, { persist: false })
  }, [node.id, updateNode])

  const scheduleResize = React.useCallback((patch: Partial<GenerationCanvasNode>) => {
    pendingResizePatchRef.current = patch
    if (resizeFrameRef.current !== null) return
    resizeFrameRef.current = window.requestAnimationFrame(flushPendingResize)
  }, [flushPendingResize])

  const flushScheduledResize = React.useCallback(() => {
    if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current)
    flushPendingResize()
  }, [flushPendingResize])

  const cancelDrag = React.useCallback(() => {
    pendingPointerCleanup.current?.()
    pendingPointerCleanup.current = null
    if (moveFrameRef.current !== null) window.cancelAnimationFrame(moveFrameRef.current)
    moveFrameRef.current = null
    pendingDragDeltaRef.current = null
    const drag = dragStartRef.current
    dragStartRef.current = null
    // Unmounting an unrelated offscreen card must not cancel another drag.
    if (!drag?.dragging) return
    drag.handoff?.cancel()
    clearCanvasDragPreview(drag.previewTargets)
    clearCanvasEdgeDragPreview(drag.edgePreviewTargets)
    edgeAutoPan.stop()
    if (drag.stage?.isConnected) setCanvasDragging(drag.stage, false)
    if (drag.origin.hasPointerCapture?.(drag.pointerId)) drag.origin.releasePointerCapture(drag.pointerId)
  }, [edgeAutoPan])

  React.useEffect(
    () => () => {
      cancelDrag()
      if (resizeFrameRef.current !== null) {
        window.cancelAnimationFrame(resizeFrameRef.current)
        resizeFrameRef.current = null
      }
      pendingResizePatchRef.current = null
    },
    [cancelDrag],
  )

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // Right-click opens the existing multi-selection menu, never a drag/undo barrier.
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    // 真正可编辑的富文本仍放行；画布里的 MD 预览是 contenteditable=false，正文应当成为拖动面。
    if (!target.closest('[data-audio-node-drag="true"]') && target.closest('button, input, textarea, select, [contenteditable="true"]')) return
    // 视频不再整块拦截（原 `tagName==='VIDEO' return` 让视频节点拖不动也选不中——用户真机反馈）。
    // 放行 → 节点可拖可选、参数框正常弹；视频 play/pause 点击(无位移)仍工作(拖拽有位移阈值，dragging:false)。
    event.stopPropagation()
    if (readOnly) {
      selectNode(node.id, event.shiftKey)
      return
    }
    // ⚠️ 这里刻意【不】setPointerCapture。capture 一旦在按下时抢走，浏览器会把后续
    // pointerup/click 重定向到外壳 article，子元素的 click 默认行为整类死掉——
    // <label> 弹文件框（角色/场景/道具卡上传，2026-08-03 群反馈）、画板「打开」、3D 空态启动器
    // 都栽过同一坑。capture 只有「真拖起来」才需要（接住画布外的 move/up），推迟到
    // handlePointerMove 跨过拖拽阈值那一刻再抢（见 dragStart.dragging 翻 true 处）。
    if (dragStartRef.current) {
      if (dragStartRef.current.pointerId !== event.pointerId) return
      cancelDrag()
    }
    const dragSelection = selected && isMultiSelectActive && !event.shiftKey
    dragStartRef.current = {
      pointerId: event.pointerId,
      origin: event.currentTarget,
      priorSelection: useGenerationCanvasStore.getState().selectedNodeIds,
      additive: event.shiftKey || event.ctrlKey || event.metaKey,
      pointerX: event.clientX,
      pointerY: event.clientY,
      x: node.position.x,
      y: node.position.y,
      lastDeltaX: 0,
      lastDeltaY: 0,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      multi: dragSelection,
      collapseSelectionOnClick: dragSelection,
      dragging: false,
      previewTargets: [],
      edgePreviewTargets: [],
    }
    if (!dragSelection) selectNode(node.id, event.shiftKey)
    pendingPointerCleanup.current = watchPendingNodePointer(event.currentTarget, event.pointerId, handlePointerMove, handlePointerUp, cancelDrag)
  }

  const handlePointerMove = (event: NodePointerSample) => {
    const resizeStart = resizeStartRef.current
    if (resizeStart) {
      const effectiveZoom = useGenerationCanvasStore.getState().canvasZoom || 1
      const deltaX = Math.round((event.clientX - resizeStart.pointerX) / effectiveZoom)
      const deltaY = Math.round((event.clientY - resizeStart.pointerY) / effectiveZoom)
      const pullsWest = resizeStart.direction.includes('w')
      const pullsEast = resizeStart.direction.includes('e')
      const pullsNorth = resizeStart.direction.includes('n')
      const pullsSouth = resizeStart.direction.includes('s')
      // Compute the stored media aspect ratio (image or video)
      const mediaAspect =
        typeof node.meta?.imageAspectRatio === 'number' && node.meta.imageAspectRatio > 0
          ? node.meta.imageAspectRatio
          : typeof node.meta?.videoAspectRatio === 'number' && node.meta.videoAspectRatio > 0
            ? node.meta.videoAspectRatio
            : null
      let nextWidth: number
      let nextHeight: number
      if (mediaAspect) {
        // 等比缩放：任意把手（含四角/上下边）都锁图片比例，拉完不留空框。
        // 水平把手（含四角）以宽为主导，纯上下把手以高为主导；触界时按比例回算另一维。
        if (pullsEast || pullsWest) {
          nextWidth = clampNumber(
            pullsWest ? resizeStart.width - deltaX : resizeStart.width + deltaX,
            MIN_NODE_WIDTH,
            MAX_NODE_WIDTH,
          )
          nextHeight = Math.round(nextWidth / mediaAspect)
          if (nextHeight < MIN_NODE_HEIGHT || nextHeight > MAX_NODE_HEIGHT) {
            nextHeight = clampNumber(nextHeight, MIN_NODE_HEIGHT, MAX_NODE_HEIGHT)
            nextWidth = clampNumber(Math.round(nextHeight * mediaAspect), MIN_NODE_WIDTH, MAX_NODE_WIDTH)
          }
        } else {
          nextHeight = clampNumber(
            pullsNorth ? resizeStart.height - deltaY : resizeStart.height + deltaY,
            MIN_NODE_HEIGHT,
            MAX_NODE_HEIGHT,
          )
          nextWidth = Math.round(nextHeight * mediaAspect)
          if (nextWidth < MIN_NODE_WIDTH || nextWidth > MAX_NODE_WIDTH) {
            nextWidth = clampNumber(nextWidth, MIN_NODE_WIDTH, MAX_NODE_WIDTH)
            nextHeight = clampNumber(Math.round(nextWidth / mediaAspect), MIN_NODE_HEIGHT, MAX_NODE_HEIGHT)
          }
        }
      } else {
        // 无媒体比例（未生成 / text 节点）：自由拉伸，按 kind 的 bounds clamp。
        nextWidth = pullsWest
          ? clampNumber(resizeStart.width - deltaX, sizeBounds.minWidth, sizeBounds.maxWidth)
          : pullsEast
            ? clampNumber(resizeStart.width + deltaX, sizeBounds.minWidth, sizeBounds.maxWidth)
            : resizeStart.width
        nextHeight = pullsNorth
          ? clampNumber(resizeStart.height - deltaY, sizeBounds.minHeight, sizeBounds.maxHeight)
          : pullsSouth
            ? clampNumber(resizeStart.height + deltaY, sizeBounds.minHeight, sizeBounds.maxHeight)
            : resizeStart.height
      }
      scheduleResize({
          position: {
            x: pullsWest ? resizeStart.x + resizeStart.width - nextWidth : resizeStart.x,
            y: pullsNorth ? resizeStart.y + resizeStart.height - nextHeight : resizeStart.y,
          },
          size: {
            width: nextWidth,
            height: nextHeight,
          },
          meta: {
            ...(node.meta || {}),
            userResized: true,
            previewHeight: nextHeight,
          },
        })
      return
    }
    const dragStart = dragStartRef.current
    if (!dragStart || dragStart.pointerId !== event.pointerId) return
    // capture 推迟后，「阈值内松手在画布外」会收不到 pointerup——按键已松的残留 move 必须清态，
    // 否则节点会无按键跟着光标跑。
    if (event.buttons === 0) return cancelDrag()
    const effectiveZoom = useGenerationCanvasStore.getState().canvasZoom || 1
    const deltaX = Math.round((event.clientX - dragStart.pointerX) / effectiveZoom)
    const deltaY = Math.round((event.clientY - dragStart.pointerY) / effectiveZoom)
    if (!dragStart.dragging) {
      if (Math.abs(deltaX) < 2 && Math.abs(deltaY) < 2) return
      dragStart.dragging = true
      dragStart.stage = event.currentTarget.closest('.generation-canvas-v2__stage')
      if (!dragStart.multi && !dragStart.additive && !DRAG_ISOLATION_TRIAL) {
        dragStart.handoff = createPetHandoff(event.currentTarget, node.id)
      }
      dragStart.previewTargets = collectNodeDragPreviewTargets(event.currentTarget, dragStart.multi)
      dragStart.edgePreviewTargets = collectCanvasEdgeDragPreviewTargets(
        event.currentTarget,
        new Set(
          dragStart.previewTargets
            .map(({ element }) => element.dataset.nodeId || '')
            .filter(Boolean),
        ),
      )
      setCanvasDragging(event.currentTarget, true)

      // 真开拖这一刻才抢 capture：从此 move/up 稳定送达外壳（可拖出画布），且 click 会被
      // 重定向到外壳=拖完不会误触子元素（label 不弹文件框）。短按（阈值内）永远不 capture，
      // 子元素 click 默认行为（弹文件框/按钮）完好——这是「短按点、长按拖」两全的机制保证。
      if (typeof event.currentTarget.setPointerCapture === 'function') {
        event.currentTarget.setPointerCapture(event.pointerId)
      }
    }
    event.preventDefault()
    event.stopPropagation()
    dragStart.lastClientX = event.clientX
    dragStart.lastClientY = event.clientY
    dragStart.lastDeltaX = deltaX
    dragStart.lastDeltaY = deltaY
    scheduleDragPreview({ x: deltaX, y: deltaY })
    if (dragStart.handoff?.move(event)) edgeAutoPan.stop()
    else if (!DRAG_ISOLATION_TRIAL) edgeAutoPan.update(event.clientX, event.clientY, handleEdgePan)
  }

  const handlePointerUp = (event: NodePointerSample) => {
    const dragStart = dragStartRef.current
    if (dragStart && dragStart.pointerId !== event.pointerId) return
    pendingPointerCleanup.current?.()
    pendingPointerCleanup.current = null
    if (dragStart?.handoff?.drop(event)) {
      // Movement is still just a DOM preview. Restore it without touching
      // the undo/redo journal, the persisted graph or its event stream.
      cancelDrag()
      const state = useGenerationCanvasStore.getState()
      if (state.selectedNodeIds.length === 1 && state.selectedNodeIds[0] === node.id && !dragStart.priorSelection.includes(node.id)) {
        state.selectNodes(dragStart.priorSelection)
      }
      return
    }
    edgeAutoPan.stop()
    flushScheduledMove()
    flushScheduledResize()
    if (dragStart?.dragging) {
      captureHistory()
      if (dragStart.multi) {
        moveSelectedNodes(
          { x: dragStart.lastDeltaX, y: dragStart.lastDeltaY },
          { persist: false, emit: false },
        )
      } else {
        moveNode(
          node.id,
          {
            x: Math.round(dragStart.x + dragStart.lastDeltaX),
            y: Math.round(dragStart.y + dragStart.lastDeltaY),
          },
          { persist: false, emit: false },
        )
      }
      clearCanvasDragPreview(dragStart.previewTargets)
      clearCanvasEdgeDragPreview(dragStart.edgePreviewTargets)
    }
    const hadResize = Boolean(resizeStartRef.current)
    if (dragStart?.dragging || hadResize) {
      if (dragStart?.dragging) emitDragSettled(dragStart.multi)
      commitPersistedChange()
    }
    if (dragStart && !dragStart.dragging && dragStart.collapseSelectionOnClick) {
      selectNode(node.id, false)
    }
    dragStartRef.current = null
    resizeStartRef.current = null
    if (dragStart?.dragging) setCanvasDragging(event.currentTarget, false)
    if (
      typeof event.currentTarget.hasPointerCapture === 'function' &&
      typeof event.currentTarget.releasePointerCapture === 'function' &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const handleResizePointerDown = (direction: ResizeDirection) => (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (readOnly) return
    captureHistory()
    pendingResizePatchRef.current = null
    resizeStartRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      x: node.position.x,
      y: node.position.y,
      width: visualSize.width,
      height: visualSize.height,
      direction,
    }
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
  }
  return { handlePointerDown, handlePointerMove, handlePointerUp, handleResizePointerDown }
}
