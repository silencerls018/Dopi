import '../styles/canvasSelectionGroups.css'
import React from 'react'
import { watchMediaModelCatalog } from '../../../config/nativeMediaRefresh'
import { useVideoAudioSplitDelivery } from '../nodes/useVideoAudioSplit'
import { useCanvasStickerTool } from '../stickers/useCanvasStickerTool'
import { trackCanvasInteractions } from './canvasInteractionQuiet'
import { DISABLE_SELECTION_DIMMING_TRIAL } from './selectionDimmingTrial'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { cn } from '../../../utils/cn'
import { WORKSPACE_FILE_DRAG_MIME } from '../../explorer/workspaceFileDrag'
import { ASSET_LIBRARY_DRAG_MIME } from '../../assets/assetLibraryDrag'
import { CanvasProjectAssetsSession } from '../../assets/CanvasProjectAssetsSession'
import { handleCanvasStageDrop } from './canvasStageDrop'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { getGenerationNodeComponent } from '../nodes/renderRegistry'
import { completeNodeConnection } from '../nodes/completeNodeConnection'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useBatchPlanPreviewStore } from './batchPlanPreview'
import { useCanvasGroupActions } from './useCanvasGroupActions'
import { useWorkbenchStore } from '../../workbenchStore'
import { GroupFrameList } from './GroupFrame'
import { getGroupDescendantNodeIds } from '../model/groupHierarchy'
import '../styles/cosmicGroups.css'
import { anyNodeVisibleInViewport, useAutoFitOnLoad } from './useAutoFitOnLoad'
import { useCanvasShortcuts } from './useCanvasShortcuts'
import { useCanvasPointerInteractions } from './useCanvasPointerInteractions'
import { useCanvasContextNodeMenu } from './useCanvasContextNodeMenu'
import { useDragToConnect, type CanvasConnectionEmptyDrop } from './useDragToConnect'
import { CanvasEmptyState } from './CanvasEmptyState'
import { CanvasNavigationStack } from './CanvasNavigationStack'
import { SelectionPromptSaveController } from './SelectionPromptSaveController'
import { useNodeAppearTracking } from './useNodeAppearTracking'
import { useTidyCanvas } from './useTidyCanvas'
import { CanvasSelectionTidyPreview } from './CanvasSelectionTidyPreview'
import { useSelectionTidyFeedback } from './selectionTidyFeedback'
import { useSelectionTidyViewport } from './useSelectionTidyViewport'
import {
  clampNumber,
  getCollapsedGroupNodeIds,
  getCanvasGroupBoxes,
  getNodeSize,
  getSelectedBounds,
} from './generationCanvasGeometry'
import { useCanvasViewport } from './useCanvasViewport'
import CanvasEdgeLayer, { type ActiveEdge } from './CanvasEdgeLayer'
import { isDenseCanvasOverview, shouldRenderFullNodeContent, shouldUseLightweightNodeRendering } from './canvasNodeLevelOfDetail'
import { LightweightGenerationNode } from './LightweightGenerationNode'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import { useCanvasSelectionDrag } from './useCanvasSelectionDrag'
import { CanvasSelectionToolbar } from './CanvasSelectionToolbar'
import { CanvasBatchGenerateDock } from './CanvasBatchGenerateDock'
import { useCanvasProductionActions } from './useCanvasProductionActions'
import { useCanvasScreenshotCapture } from './useCanvasScreenshotCapture'
import { useCanvasContextUpload } from './useCanvasContextUpload'
import { categoryAllowsCreation, categoryDefaultCreationKind } from '../model/categoryCreationPolicy'
import { CanvasNodeCreationMenus, type CanvasConnectionCreateMenu } from './CanvasNodeCreationMenus'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useCanvasFocusMode } from './canvasFocusMode'
import { usePromptGroupShortcut } from './usePromptGroupShortcut'
import { CanvasSceneSwitcher } from './CanvasSceneSwitcher'
import { useCanvasEdgeVisibility } from './useCanvasEdgeVisibility'
import { useSelectionFocusMode } from './selectionFocusPreference'
import { CanvasConnectionHighlights } from './CanvasConnectionHighlights'
import { CanvasMultiSelectionBounds } from './CanvasMultiSelectionBounds'
import { isCanvasPointerLockedTarget } from './canvasPointerGestureModel'
import { CANVAS_MIN_ZOOM, CANVAS_RESET_ZOOM } from './canvasDoubleClickViewport'
import { CanvasEdgeAutoPanContext, useCanvasEdgeAutoPanController } from './CanvasEdgeAutoPan'
import { CANVAS_BACKGROUND_COLOR_VALUES, useCanvasAppearancePreference } from './canvasAppearancePreference'
import { resolveCanvasCursorSet, useCanvasCursorPreference, useCustomCanvasCursor } from './canvasCursorPreference'
import { queueCanvasNodeForChat } from './canvasChatConnectionTarget'
import { availableConnectionCreateKinds } from './connectionCreateMenuKinds'
import { useCanvasConnectionCancellation } from './useCanvasConnectionCancellation'
import { CanvasStarfieldBackground } from './CanvasStarfieldBackground'
import type { EndTimeViewControl } from './CanvasEndTimeBackground'
import { isStarfieldActive } from './canvasAppearancePreference'
import { requestWhiteboardAutoOpen } from '../nodes/whiteboard/whiteboardOpenRequest'
import { canDeriveDepthVideo, createDepthVideoNode } from '../nodes/depthVideoNode'
import '../styles/generationCanvas.css'
import '../styles/dragIsolationTrial.css'
import { DRAG_ISOLATION_TRIAL } from './dragIsolationTrial'
import { DiagnosticEmptyNode } from '../nodes/DiagnosticEmptyNode'
import { DragDiagnosticPanel } from './DragDiagnosticPanel'
import { CanvasCategoryNavigation } from './categoryNavigation/CanvasCategoryNavigation'
import { useComfyuiNodeLifecycle } from '../nodes/comfyui/useComfyuiNodeLifecycle'
import { useCanvasChatFocus } from './useCanvasChatFocus'
import { registerCanvasCamera } from '../../capability/liveCanvasView'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

const BatchPlanOverlay = lazyWithChunkBoundary('批量生成面板', () =>
  import('./BatchPlanOverlay').then((module) => ({ default: module.BatchPlanOverlay })),
)

const MULTI_SELECTION_BOUNDS_PADDING = 16

function isEndTimeInteractionTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('[data-end-time-interaction="true"]'))
}

type GenerationCanvasProps = {
  readOnly?: boolean
}

export default function GenerationCanvas({ readOnly = false }: GenerationCanvasProps): JSX.Element {
  useComfyuiNodeLifecycle(!readOnly)
  useVideoAudioSplitDelivery(!readOnly)
  React.useEffect(trackCanvasInteractions, [])
  React.useLayoutEffect(() => {
    if (DRAG_ISOLATION_TRIAL) {
      document.documentElement.setAttribute('data-drag-isolation-trial', 'true')
      document.documentElement.setAttribute('data-ambient-drag-trial', 'true')
    }
    return () => {
      document.documentElement.removeAttribute('data-drag-isolation-trial')
      document.documentElement.removeAttribute('data-ambient-drag-trial')
      window.dispatchEvent(new Event('ambient-drag-trial-ended'))
    }
  }, [])
  const { t } = useTranslation()
  const performanceMode = useCanvasPerformanceStore((state) => state.enabled)
  const [canvasAppearance, setCanvasAppearance] = useCanvasAppearancePreference()
  const [endTimeViewControl, setEndTimeViewControl] = React.useState<EndTimeViewControl | null>(null)
  const starfieldActive = !DRAG_ISOLATION_TRIAL && isStarfieldActive(canvasAppearance, performanceMode)
  const canvasCursor = useCanvasCursorPreference()
  const customCursor = useCustomCanvasCursor(canvasCursor === 'custom')
  const canvasCursorSet = React.useMemo(() => resolveCanvasCursorSet(canvasCursor, customCursor), [canvasCursor, customCursor])
  const canvasFocusMode = useCanvasFocusMode()
  const composerPinned = useCanvasComposerPreference(state => state.pinned)
  const isReady = useGenerationCanvasStore((state) => state.isReady)
  React.useEffect(() => isReady && !readOnly ? watchMediaModelCatalog() : undefined, [isReady, readOnly])
  const allNodes = useGenerationCanvasStore((state) => state.nodes)
  const allEdges = useGenerationCanvasStore((state) => state.edges)
  const allGroups = useGenerationCanvasStore((state) => state.groups)
  const hasBatchPlanPreview = useBatchPlanPreviewStore((state) => Boolean(state.plan))
  const activeCategoryId = useWorkbenchStore((state) => state.activeCategoryId)
  // Phase E3: filter nodes by active sub-canvas. Nodes with no categoryId
  // fall back to the project default ("shots") so legacy projects keep
  // rendering until E4 migrates them.
  const nodes = React.useMemo(() => {
    // Refresh geometry caches once when the global panel footprint changes.
    void composerPinned
    if (!activeCategoryId) return allNodes.slice()
    return allNodes.filter((node) => (node.categoryId || 'shots') === activeCategoryId)
  }, [allNodes, activeCategoryId, composerPinned])
  const visibleNodeIds = React.useMemo(() => new Set(nodes.map((n) => n.id)), [nodes])
  const edges = React.useMemo(
    () => allEdges.filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)),
    [allEdges, visibleNodeIds],
  )
  const groups = React.useMemo(
    () => allGroups.filter((group) => group.categoryId === activeCategoryId),
    [activeCategoryId, allGroups],
  )
  const selectedNodeIds = useGenerationCanvasStore((state) => state.selectedNodeIds)
  const addNode = useGenerationCanvasStore((state) => state.addNode)
  const startConnection = useGenerationCanvasStore((state) => state.startConnection)
  const clearSelection = useGenerationCanvasStore((state) => state.clearSelection)
  const selectNodesInRect = useGenerationCanvasStore((state) => state.selectNodesInRect)
  const deleteSelectedNodes = useGenerationCanvasStore((state) => state.deleteSelectedNodes)
  const copySelectedNodes = useGenerationCanvasStore((state) => state.copySelectedNodes)
  const pasteNodes = useGenerationCanvasStore((state) => state.pasteNodes)
  const selectNode = useGenerationCanvasStore((state) => state.selectNode)
  const selectNodes = useGenerationCanvasStore((state) => state.selectNodes)
  const moveSelectedNodes = useGenerationCanvasStore((state) => state.moveSelectedNodes)
  const moveGroupNodes = useGenerationCanvasStore((state) => state.moveGroupNodes)
  const captureHistory = useGenerationCanvasStore((state) => state.captureHistory)
  const commitPersistedChange = useGenerationCanvasStore((state) => state.commitPersistedChange)
  const disconnectEdge = useGenerationCanvasStore((state) => state.disconnectEdge)
  const pendingConnectionSourceId = useGenerationCanvasStore((state) => state.pendingConnectionSourceId)
  const pendingConnectionSourceSide = useGenerationCanvasStore((state) => state.pendingConnectionSourceSide)
  const cancelConnection = useGenerationCanvasStore((state) => state.cancelConnection)
  const setGroupCollapsed = useGenerationCanvasStore((state) => state.setGroupCollapsed)
  const undo = useGenerationCanvasStore((state) => state.undo)
  const redo = useGenerationCanvasStore((state) => state.redo)
  const markReady = useGenerationCanvasStore((state) => state.markReady)
  const selectedSet = React.useMemo(() => new Set(selectedNodeIds), [selectedNodeIds])
  const nodeById = React.useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const groupBoxes = React.useMemo(() => getCanvasGroupBoxes(groups, nodes), [groups, nodes])
  const collapsedNodeIds = React.useMemo(() => getCollapsedGroupNodeIds(groups), [groups])
  const visibleSelectedNodeIds = React.useMemo(() => selectedNodeIds.filter((nodeId) => visibleNodeIds.has(nodeId) && !collapsedNodeIds.has(nodeId)), [visibleNodeIds, collapsedNodeIds, selectedNodeIds])
  const selectedBounds = React.useMemo(() => getSelectedBounds(nodes, visibleSelectedNodeIds), [nodes, visibleSelectedNodeIds])
  const selectionCoveredGroups = React.useMemo(() => new Set(groups.filter(group => {
    if (group.collapsed) return false
    const members = getGroupDescendantNodeIds(group.id, groups).filter(id => nodeById.has(id))
    return members.length > 1 && members.every(id => selectedSet.has(id) && !collapsedNodeIds.has(id))
  }).map(group => group.id)), [groups, nodeById, selectedSet, collapsedNodeIds])
  const selectedGroupIds = React.useMemo(() => {
    return groups
      .filter((group) => {
        const memberIds = group.nodeIds.filter((nodeId) => {
          const node = nodeById.get(nodeId)
          return node && (node.categoryId || 'shots') === group.categoryId
        })
        return memberIds.length > 0 && memberIds.every((nodeId) => selectedSet.has(nodeId))
      })
      .map((group) => group.id)
  }, [groups, nodeById, selectedSet])

  // Pan/zoom + 视口虚拟化收口到 useCanvasViewport（壳组件顶死 800 行，抽出腾 headroom）。
  const {
    categoryViewports,
    setViewport,
    liveViewport,
    zoom,
    offset,
    stageRef,
    canvasLayerRef,
    stageSize,
    visibleNodesForRender,
    visibleEdgeNodeIds,
    offsetRef,
    zoomRef,
    stageSizeRef,
  } = useCanvasViewport(activeCategoryId, nodes)
  const stickerTool = useCanvasStickerTool({ stageRef, categoryId: activeCategoryId, disabled: readOnly })
  const edgeAutoPan = useCanvasEdgeAutoPanController(stageRef, setViewport)
  const edgesForRender = React.useMemo(() => {
    if (!visibleEdgeNodeIds) return edges
    return edges.filter((edge) => visibleEdgeNodeIds.has(edge.source) || visibleEdgeNodeIds.has(edge.target))
  }, [edges, visibleEdgeNodeIds])
  const selectionFocus = useSelectionFocusMode()
  const edgeVisibility = useCanvasEdgeVisibility({ zoom, edges, edgesForRender, selectedNodeIds: visibleSelectedNodeIds, showFocusDepth: selectionFocus === 'depth' })
  // 不能在 JSX 里直接 filter：GenerationCanvas 因任一节点进度更新而重渲时会制造新数组，
  // 击穿 CanvasEdgeLayer 的 React.memo，并让全部贝塞尔几何重新计算。
  const displayedEdgesForRender = React.useMemo(
    () => edgeVisibility.displayedEdges.filter(
      (edge) => !collapsedNodeIds.has(edge.source) && !collapsedNodeIds.has(edge.target),
    ),
    [collapsedNodeIds, edgeVisibility.displayedEdges],
  )
  // 节点层和关联描边必须共享同一份可见列表；否则折叠组里的节点虽然不渲染，描边仍会漏出来。
  const displayedNodesForRender = React.useMemo(
    () => visibleNodesForRender.filter((node) => !collapsedNodeIds.has(node.id)),
    [collapsedNodeIds, visibleNodesForRender],
  )
  // 出现动画：只让**新落点**节点弹入（add/paste/Agent），开项目时已有节点不齐闪（实现见 hook）。
  const appearNodeIds = useNodeAppearTracking(allNodes)
  const { isTidying, tidy } = useTidyCanvas(activeCategoryId)
  const selectionTidying = useSelectionTidyFeedback(state => state.animating && state.result?.categoryId === activeCategoryId)
  const {
    contextNodeMenu,
    setContextNodeMenu,
    prepareContextMenuPointerDown,
    handleContextMenuPointerMove,
    finishContextMenuPointerUp,
    handleStageContextMenu,
  } = useCanvasContextNodeMenu({
    readOnly,
    stageRef,
    offsetRef,
    zoomRef,
    pendingConnectionSourceId,
    clearSelection,
  })
  const contextUpload = useCanvasContextUpload(activeCategoryId)
  const [connectionCreateMenu, setConnectionCreateMenu] = React.useState<CanvasConnectionCreateMenu | null>(null)
  useCanvasConnectionCancellation({
    pendingConnectionSourceId,
    connectionMenuOpen: Boolean(connectionCreateMenu),
    cancelConnection,
    closeConnectionMenu: () => { setConnectionCreateMenu(null); setContextNodeMenu(null) },
  })
  React.useEffect(() => {
    setContextNodeMenu(null)
    setConnectionCreateMenu(null)
  }, [activeCategoryId, setContextNodeMenu])
  const [activeEdge, setActiveEdge] = React.useState<ActiveEdge | null>(null)
  const activeEdgeId = activeEdge?.id ?? null
  const [minimapVisible, setMinimapVisible] = React.useState(true)

  React.useEffect(() => {
    markReady()
  }, [markReady])

  React.useEffect(() => {
    if (!activeEdgeId || (!edgeVisibility.manuallyHidden && edges.some((edge) => edge.id === activeEdgeId))) return
    setActiveEdge(null)
  }, [activeEdgeId, edges, edgeVisibility.manuallyHidden])

  // allNodes 的最新值给 drag-connection 等效应读（offset/zoom/stageSize 的 ref 由 useCanvasViewport 提供）。
  const allNodesRef = React.useRef(allNodes)
  allNodesRef.current = allNodes

  const pointer = useCanvasPointerInteractions({
    smoothWheelZoom: starfieldActive && (canvasAppearance.starfieldStyle === 'space' || canvasAppearance.starfieldStyle === 'nebula'),
    readOnly,
    stageRef,
    offsetRef,
    zoomRef,
    setViewport,
    activeCategoryId,
    clearSelection,
    setContextNodeMenu,
    setActiveEdge,
    activeEdgeId,
    selectNodesInRect,
  })
  const { setViewportTransform, animateViewportTo, zoomAtStagePoint } = pointer
  useSelectionTidyViewport({ categoryId: activeCategoryId, stageRef, zoomRef, offsetRef, animateViewportTo })
  const { handleGroupFramePointerDown, handleSelectionBoundsPointerDown } = useCanvasSelectionDrag({
    readOnly,
    selectedNodeCount: visibleSelectedNodeIds.length,
    zoomRef,
    captureHistory,
    commitPersistedChange,
    moveGroupNodes,
    moveSelectedNodes,
    selectNodes,
  })


  React.useEffect(() => {
    if (!contextNodeMenu) return undefined
    const closeMenu = (event?: Event) => {
      const target = event?.target instanceof Element ? event.target : null
      if (target?.closest('.generation-canvas-v2__context-node-menu')) return
      setContextNodeMenu(null)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', closeMenu)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('blur', closeMenu)
    return () => {
      window.removeEventListener('pointerdown', closeMenu)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('blur', closeMenu)
    }
  }, [contextNodeMenu, setContextNodeMenu])

  React.useEffect(() => {
    if (!connectionCreateMenu) return undefined
    const closeMenu = () => {
      setConnectionCreateMenu(null)
      cancelConnection()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', closeMenu)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('blur', closeMenu)
    return () => {
      window.removeEventListener('pointerdown', closeMenu)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('blur', closeMenu)
    }
  }, [cancelConnection, connectionCreateMenu])

  React.useEffect(() => {
    if (!connectionCreateMenu) return
    if (!pendingConnectionSourceId) return
    if (pendingConnectionSourceId === connectionCreateMenu.sourceNodeId) return
    setConnectionCreateMenu(null)
  }, [connectionCreateMenu, pendingConnectionSourceId])

  // 成组动作与批量生产分开收口，避免生成链路出现第二个实现。
  const {
    handleGroupSelectedNodes,
    handleUngroupSelectedNodes,
    handleConnectToGroup,
    contactSheetCount,
    handleBuildContactSheet,
  } = useCanvasGroupActions({ activeCategoryId, selectedGroupIds, selectedNodeIds })
  const production = useCanvasProductionActions({ activeCategoryId, selectedNodeIds })
  const handlePromptGroupSelectedNodes = usePromptGroupShortcut(activeCategoryId)

  const handleDropConnectionOnEmpty = React.useCallback(({
    sourceNodeId,
    sourceSide,
    stagePoint,
    canvasPoint,
  }: CanvasConnectionEmptyDrop) => {
    if (!allNodesRef.current.some((node) => node.id === sourceNodeId) || !stageRef.current) {
      cancelConnection()
      return
    }
    setContextNodeMenu(null)
    cancelConnection()
    setConnectionCreateMenu({
      sourceNodeId,
      sourceSide,
      stageX: stagePoint.x,
      stageY: stagePoint.y,
      canvasX: Math.round(canvasPoint.x),
      canvasY: Math.round(canvasPoint.y),
    })
  }, [cancelConnection, setContextNodeMenu, stageRef])

  // 拖拽连线跟踪（含 rAF 节流预览线）抽到 useDragToConnect（R9/B3）
  const { pendingCursorPos, hoveredConnectionTargetId } = useDragToConnect({
    readOnly,
    pendingConnectionSourceId,
    pendingConnectionSourceSide,
    stageRef,
    offsetRef,
    zoomRef,
    cancelConnection,
    onDropOnGroup: handleConnectToGroup,
    onDropOnEmpty: handleDropConnectionOnEmpty,
  })

  const lastPastePositionRef = React.useRef<{ x: number; y: number } | null>(null)

  const getCanvasPointFromClientPoint = React.useCallback((clientX: number, clientY: number) => {
    if (!stageRef.current) return null
    const rect = stageRef.current.getBoundingClientRect()
    return {
      x: (clientX - rect.left - offsetRef.current.x) / zoomRef.current,
      y: (clientY - rect.top - offsetRef.current.y) / zoomRef.current,
    }
  }, [offsetRef, stageRef, zoomRef])

  const rememberPastePositionFromClientPoint = React.useCallback((clientX: number, clientY: number) => {
    const point = getCanvasPointFromClientPoint(clientX, clientY)
    if (!point) return
    lastPastePositionRef.current = {
      x: Math.round(point.x),
      y: Math.round(point.y),
    }
  }, [getCanvasPointFromClientPoint])

  const getToolbarInsertionPosition = React.useCallback(
    () => {
      const rect = stageRef.current?.getBoundingClientRect()
      const viewportAnchor = rect
        // 生成节点默认落在上半区：下方要留出完整 composer，比例切换才能保持同一连接侧且不出屏。
        ? { x: rect.width * 0.38, y: rect.height * 0.28 }
        : { x: 360, y: 280 }
      return {
        x: Math.round((viewportAnchor.x - offsetRef.current.x) / zoomRef.current),
        y: Math.round((viewportAnchor.y - offsetRef.current.y) / zoomRef.current),
      }
    },
    [offsetRef, zoomRef, stageRef],
  )

  const { screenshotOverlay } = useCanvasScreenshotCapture({ readOnly: readOnly || !isReady, stageRef, getInsertPosition: getToolbarInsertionPosition, categoryId: activeCategoryId })

  const getPastePosition = React.useCallback(
    () => lastPastePositionRef.current ?? getToolbarInsertionPosition(),
    [getToolbarInsertionPosition],
  )

  const handleZoomTo = React.useCallback((nextZoom: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) {
      setViewportTransform(nextZoom, offsetRef.current)
      return
    }
    zoomAtStagePoint(nextZoom, { x: rect.width / 2, y: rect.height / 2 })
  }, [offsetRef, setViewportTransform, stageRef, zoomAtStagePoint])
  const handleZoomByStep = React.useCallback((direction: -1 | 1) => {
    const factor = direction > 0 ? 1.1 : 1 / 1.1
    handleZoomTo(clampNumber((zoomRef.current || 1) * factor, CANVAS_MIN_ZOOM, 3))
  }, [handleZoomTo, zoomRef])

  useCanvasShortcuts({
    readOnly,
    stageRef,
    selectedNodeCount: visibleSelectedNodeIds.length,
    selectedGroupCount: selectedGroupIds.length,
    activeCategoryId,
    setActiveEdge,
    cancelConnection,
    deleteSelectedNodes,
    groupSelectedNodes: handleGroupSelectedNodes,
    promptGroupSelectedNodes: handlePromptGroupSelectedNodes,
    ungroupSelectedNodes: handleUngroupSelectedNodes,
    copySelectedNodes,
    pasteNodes,
    getPastePosition,
    zoomByStep: handleZoomByStep,
    undo,
    redo,
  })

  const handleStageDrop = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    handleCanvasStageDrop(event, { readOnly, offset: offsetRef.current, zoom: zoomRef.current, activeCategoryId })
  }, [activeCategoryId, offsetRef, readOnly, zoomRef])

  const handleStagePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    rememberPastePositionFromClientPoint(event.clientX, event.clientY)
    pointer.onPointerDown(event)
  }, [pointer, rememberPastePositionFromClientPoint])

  // 放大提示词等独立面板从按下到抬起整段归自己；按 pointerId 记账，避免指针移出面板后又被画布半途接管。
  // 反过来，从画布开始的平移即使途中经过面板仍应正常收尾，因此不能只按 move/up 当下 target 判断。
  const canvasPointerLockIdsRef = React.useRef(new Set<number>())
  const handleStagePointerDownCapture = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    // A menu can stop pointer-up and unmount; a new press starts a fresh gesture.
    canvasPointerLockIdsRef.current.delete(event.pointerId)
    if (isCanvasPointerLockedTarget(event.target)) {
      canvasPointerLockIdsRef.current.add(event.pointerId)
      return
    }
    if (stickerTool.onPointerDownCapture(event)) return
    if (prepareContextMenuPointerDown(event)) {
      event.stopPropagation()
      return
    }
    pointer.onPointerDownCapture(event)
  }, [pointer, prepareContextMenuPointerDown, stickerTool])

  const handleStagePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (canvasPointerLockIdsRef.current.has(event.pointerId)) return
    handleContextMenuPointerMove(event)
    rememberPastePositionFromClientPoint(event.clientX, event.clientY)
    pointer.onPointerMove(event)
  }, [handleContextMenuPointerMove, pointer, rememberPastePositionFromClientPoint])

  const handleStagePointerUp = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (canvasPointerLockIdsRef.current.delete(event.pointerId)) return
    pointer.onPointerUp(event)
    finishContextMenuPointerUp(event, event.button === 2 && pointer.shouldSuppressContextMenu())
  }, [finishContextMenuPointerUp, pointer])

  const handleStagePointerCancel = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (canvasPointerLockIdsRef.current.delete(event.pointerId)) return
    pointer.onPointerCancel(event)
  }, [pointer])

  const handleAddContextNode = (
    kind: GenerationNodeKind,
    menu: NonNullable<typeof contextNodeMenu>,
  ) => {
    setContextNodeMenu(null)
    if (!categoryAllowsCreation(activeCategoryId, kind)) return
    addNode({
      kind,
      position: { x: menu.canvasX, y: menu.canvasY },
      categoryId: activeCategoryId,
      exactPosition: true,
      select: true,
    })
  }

  const handleAddConnectedNode = (kind: GenerationNodeKind) => {
    if (!connectionCreateMenu || !categoryAllowsCreation(activeCategoryId, kind)) return
    const sourceNodeId = connectionCreateMenu.sourceNodeId
    const sourceSide = connectionCreateMenu.sourceSide
    const created = addNode({
      kind,
      position: { x: connectionCreateMenu.canvasX, y: connectionCreateMenu.canvasY },
      categoryId: activeCategoryId,
      exactPosition: true,
      select: false,
    })
    if (kind === 'whiteboard') requestWhiteboardAutoOpen(created.id)
    startConnection(sourceNodeId, sourceSide)
    completeNodeConnection(created.id)
    selectNode(created.id)
    setConnectionCreateMenu(null)
  }

  const handleAddConnectedDepthVideo = React.useCallback(() => {
    if (!connectionCreateMenu) return
    createDepthVideoNode(connectionCreateMenu.sourceNodeId, {
      x: connectionCreateMenu.canvasX,
      y: connectionCreateMenu.canvasY,
    })
    cancelConnection()
    setConnectionCreateMenu(null)
  }, [cancelConnection, connectionCreateMenu])

  const connectionCreateKinds = React.useMemo(() => {
    if (!connectionCreateMenu) return []
    const anchorNode = allNodes.find((node) => node.id === connectionCreateMenu.sourceNodeId)
    return anchorNode
      ? availableConnectionCreateKinds(anchorNode, connectionCreateMenu.sourceSide, allEdges)
      : []
  }, [allEdges, allNodes, connectionCreateMenu])

  const handleOpenConnectedChatAi = React.useCallback(() => {
    if (!connectionCreateMenu) return
    if (!queueCanvasNodeForChat(connectionCreateMenu.sourceNodeId)) toast('当前聊天尚未就绪，请打开画布助手后重试。', 'info')
    cancelConnection()
    setConnectionCreateMenu(null)
  }, [cancelConnection, connectionCreateMenu])

  // animate=true：用户点「适应视图」按钮，平滑过渡；自动加载（useAutoFitOnLoad）传 false 即时定位，避免每次开项目都「飞入」。
  const fitView = React.useCallback((animate = false) => {
    if (!nodes.length || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const padding = 80
    const minX = Math.min(...nodes.map((n) => n.position.x))
    const minY = Math.min(...nodes.map((n) => n.position.y))
    const maxX = Math.max(...nodes.map((n) => n.position.x + getNodeSize(n).width))
    const maxY = Math.max(...nodes.map((n) => n.position.y + getNodeSize(n).height))
    const contentW = maxX - minX + padding * 2
    const contentH = maxY - minY + padding * 2
    const nextZoom = Math.min(1.2, Math.min(rect.width / contentW, rect.height / contentH))
    const nextOffset = {
      x: (rect.width - contentW * nextZoom) / 2 - (minX - padding) * nextZoom,
      y: (rect.height - contentH * nextZoom) / 2 - (minY - padding) * nextZoom,
    }
    if (animate) animateViewportTo(nextZoom, nextOffset, 200)
    else setViewportTransform(nextZoom, nextOffset)
  }, [animateViewportTo, nodes, setViewportTransform, stageRef])

  // memo 化 minimap 的跳转回调（内联会每渲染新建 → 废掉 CanvasMinimap 的 memo）。
  const handleMinimapJump = React.useCallback((point: { x: number; y: number }) => {
    const z = zoomRef.current || 1
    setViewportTransform(z, { x: stageSize.width / 2 - point.x * z, y: stageSize.height / 2 - point.y * z })
  }, [setViewportTransform, stageSize.width, stageSize.height, zoomRef])

  // 项目/分类首次加载时自动适应视图（含「历史视口框不住任何节点」的自愈式适应，
  // 防止图都在视口外、用户误以为「图消失」）。逻辑抽到 useAutoFitOnLoad（防巨壳）。
  const viewportReady = useAutoFitOnLoad({ nodes, selectedNodeIds, activeCategoryId, categoryViewports, fitView, stageRef, stageSize, zoomRef, offsetRef })
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  React.useLayoutEffect(() => {
    if (readOnly || !viewportReady || !canvasId || !projectId) return
    return registerCanvasCamera({
      canvasId, projectId, set: setViewportTransform, fit: fitView,
      hasVisibleContent: ({ zoom: z, offset: p, width, height }) =>
        anyNodeVisibleInViewport(nodes.filter(n => !collapsedNodeIds.has(n.id)), z, p, width, height) ||
        groupBoxes.some(box => box.group.collapsed && box.left * z + p.x < width && box.top * z + p.y < height &&
          (box.left + box.width) * z + p.x > 0 && (box.top + box.height) * z + p.y > 0),
      read: () => ({ ...liveViewport.read(), categoryId: activeCategoryId,
        width: stageRef.current?.clientWidth ?? 0, height: stageRef.current?.clientHeight ?? 0 }),
    })
  }, [activeCategoryId, canvasId, collapsedNodeIds, fitView, groupBoxes, liveViewport, nodes, projectId, readOnly, setViewportTransform, stageRef, viewportReady])
  const focusFlashNodeIds = useCanvasChatFocus({ activeCategoryId, stageSizeRef, zoomRef, animateViewportTo, categoryViewports, viewportReady })

  // 一次性「请适应视图」信号（落画布等批量加节点场景，见 store.requestCanvasFit）。
  // useAutoFitOnLoad 只在首次加载/切分类触发，加新节点不重跑——这里补「显式动作后揭示新内容」。
  // 用 ref 取最新 fitView，确保 360ms 后 DOM 渲染完、节点就绪时 fit 到的是最新节点集。
  const canvasFitNonce = useWorkbenchStore((state) => state.canvasFitNonce)
  const fitViewRef = React.useRef(fitView)
  fitViewRef.current = fitView
  const lastFitNonceRef = React.useRef(0)
  React.useEffect(() => {
    if (canvasFitNonce === 0 || canvasFitNonce === lastFitNonceRef.current) return
    lastFitNonceRef.current = canvasFitNonce
    const tid = setTimeout(() => fitViewRef.current(true), 360) // 等模式切换 + 节点 DOM 渲染一帧
    return () => clearTimeout(tid)
  }, [canvasFitNonce])

  const zoomPercent = Math.round(zoom * 100)
  const selectedCount = visibleSelectedNodeIds.length
  const linkFocus = selectedCount > 0 && selectionFocus === 'link'
  const selectionToolbarAnchor = React.useMemo(() => {
    if (!selectedBounds) return null
    const related = groupBoxes.filter(box => !box.group.collapsed && getGroupDescendantNodeIds(box.group.id, groups).some(id => selectedSet.has(id)))
    return {
      centerX: selectedBounds.minX + selectedBounds.width / 2,
      top: Math.min(selectedBounds.minY - MULTI_SELECTION_BOUNDS_PADDING, ...related.map(box => box.top)),
      headerBottom: related.length ? Math.max(...related.map(box => box.top + 40)) : selectedBounds.minY - MULTI_SELECTION_BOUNDS_PADDING,
    }
  }, [selectedBounds, groupBoxes, groups, selectedSet])

  const lightweightNodeMode = performanceMode && shouldUseLightweightNodeRendering(nodes.length, zoom)
  const [lightweightInteractionNodeId, setLightweightInteractionNodeId] = React.useState<string | null>(null)

  return (
    <section
      className={cn(
        'generation-canvas-v2',
        'grid grid-rows-[minmax(0,1fr)] w-full h-full min-w-0 min-h-0 bg-workbench-bg text-workbench-ink',
      )}
      aria-label={t('generationCommon.canvas.aria')}
      data-ready={isReady ? 'true' : undefined}
      data-viewport-ready={viewportReady ? 'true' : undefined}
      data-node-render-count={displayedNodesForRender.length}
      data-starfield={starfieldActive ? 'true' : undefined}
      data-canvas-scene={starfieldActive ? canvasAppearance.starfieldStyle : undefined}
      data-oxlyc-generation-canvas-import-target={!readOnly ? 'true' : undefined}
    >
      {DRAG_ISOLATION_TRIAL && <DragDiagnosticPanel />}
      <div className={cn('generation-canvas-v2__main', 'relative w-full h-full min-w-0 min-h-0')}>
        {!readOnly && !canvasFocusMode ? <CanvasSceneSwitcher /> : null}
        {!readOnly && !canvasFocusMode ? <CanvasCategoryNavigation appearance={canvasAppearance} /> : null}
        <div
          // 光标：按住即 grabbing 走 CSS `:active`（零 JS）；空格/中键/右键那几档由手势 hook
          // 直写 data-panning / data-space-pan——都不经过 React，点一下画布不再触发任何重渲染。
          className={cn('generation-canvas-v2__stage', 'group/canvas')}
          data-canvas-background-style={canvasAppearance.style}
          data-canvas-background-color={canvasAppearance.color}
          data-starfield={starfieldActive ? 'true' : undefined}
          data-canvas-cursor={canvasCursor}
          data-dense-overview={isDenseCanvasOverview(displayedNodesForRender.length, zoom) || undefined}
          data-selection-focus={selectionFocus}
          data-connecting={pendingConnectionSourceId ? 'true' : undefined}
          style={
            {
              '--generation-canvas-background-color': CANVAS_BACKGROUND_COLOR_VALUES[canvasAppearance.color],
              '--selection-dot-size': selectionFocus === 'dots' ? `${4 / Math.max(.25, zoom)}px` : undefined,
              '--generation-canvas-cursor': canvasCursorSet.default,
              '--generation-canvas-cursor-pointer': canvasCursorSet.pointer,
              '--generation-canvas-cursor-text': canvasCursorSet.text,
              '--generation-canvas-cursor-grab': canvasCursorSet.grab,
              '--generation-canvas-cursor-grabbing': canvasCursorSet.grabbing,
              '--generation-canvas-cursor-move': canvasCursorSet.move,
              '--generation-canvas-cursor-crosshair': canvasCursorSet.crosshair,
              '--generation-canvas-cursor-not-allowed': canvasCursorSet.notAllowed,
              '--generation-canvas-cursor-wait': canvasCursorSet.wait,
              '--generation-canvas-cursor-resize-horizontal': canvasCursorSet.resizeHorizontal,
              '--generation-canvas-cursor-resize-vertical': canvasCursorSet.resizeVertical,
              '--generation-canvas-cursor-resize-diagonal-a': canvasCursorSet.resizeDiagonalA,
              '--generation-canvas-cursor-resize-diagonal-b': canvasCursorSet.resizeDiagonalB,
              '--generation-canvas-cursor-zoom-in': canvasCursorSet.zoomIn,
              '--generation-canvas-cursor-zoom-out': canvasCursorSet.zoomOut,
            } as React.CSSProperties
          }
          ref={stageRef}
          onPointerDownCapture={handleStagePointerDownCapture}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerUpCapture={event => { if (!isEndTimeInteractionTarget(event.target)) stickerTool.onPointerUpCapture(event) }}
          onClickCapture={event => { if (!isEndTimeInteractionTarget(event.target)) stickerTool.onClickCapture(event) }}
          onDoubleClickCapture={event => { if (!isEndTimeInteractionTarget(event.target)) stickerTool.onClickCapture(event) }}
          onPointerCancel={handleStagePointerCancel}
          onDoubleClick={pointer.handleDoubleClick}
          onContextMenuCapture={event => { if (!isEndTimeInteractionTarget(event.target) && !stickerTool.onContextMenuCapture(event)) handleStageContextMenu(event) }}
          onDragOver={(event) => {
            if (readOnly) return
            const types = Array.from(event.dataTransfer.types)
            if (
              types.includes('Files') ||
              types.includes(WORKSPACE_FILE_DRAG_MIME) ||
              types.includes(ASSET_LIBRARY_DRAG_MIME)
            ) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={handleStageDrop}
        >
          {starfieldActive ? <CanvasStarfieldBackground mode={canvasAppearance.starfieldStyle} zoom={zoom} offset={offset} liveViewport={liveViewport} allowWebGL onEndTimeViewControlChange={setEndTimeViewControl} /> : null}
          <div
            ref={canvasLayerRef}
            // Keep the infinite root unpromoted; only bounded media cards receive pan hints.
            className={cn('generation-canvas-v2__canvas', 'absolute inset-0 origin-top-left')}
          >
            <CanvasMultiSelectionBounds bounds={selectedBounds} selectedNodeIds={visibleSelectedNodeIds} padding={MULTI_SELECTION_BOUNDS_PADDING} disabled={readOnly} onPointerDown={handleSelectionBoundsPointerDown} />
            {!readOnly ? <CanvasSelectionTidyPreview categoryId={activeCategoryId} /> : null}
            {/* 分层不变量：组框(z0) < 连线(z2) < 节点(z3)；组框不再放 nodes(z3) 里盖住边命中区。 */}
            <GroupFrameList
              boxes={groupBoxes}
              viewport={liveViewport}
              selectionCoveredGroups={selectionCoveredGroups}
              onPointerDown={handleGroupFramePointerDown}
              onToggleCollapsed={setGroupCollapsed}
              pendingConnection={!readOnly && Boolean(pendingConnectionSourceId)} pendingConnectionSide={pendingConnectionSourceSide}
              onConnectToGroup={handleConnectToGroup}
            />
            {!DRAG_ISOLATION_TRIAL && !edgeVisibility.manuallyHidden && <CanvasEdgeLayer
              edges={displayedEdgesForRender}
              nodeById={nodeById}
              zoom={zoom}
              visibleNodeIds={visibleEdgeNodeIds}
              lightweight={lightweightNodeMode}
              linkFocus={linkFocus}
              selectedNodeIds={selectedSet}
              activeEdge={activeEdge}
              readOnly={readOnly}
              pendingConnectionSourceId={connectionCreateMenu?.sourceNodeId ?? pendingConnectionSourceId}
              pendingConnectionSourceSide={connectionCreateMenu?.sourceSide ?? pendingConnectionSourceSide}
              pendingCursorPos={connectionCreateMenu ? { x: connectionCreateMenu.canvasX, y: connectionCreateMenu.canvasY } : pendingCursorPos}
              onSetActiveEdge={setActiveEdge}
              onDisconnectEdge={disconnectEdge}
              getCanvasPointFromClientPoint={getCanvasPointFromClientPoint}
            />}
            <CanvasEdgeAutoPanContext.Provider value={edgeAutoPan}>
              <div className={cn('generation-canvas-v2__nodes', 'absolute top-0 left-0 w-full h-full')} data-tidying={isTidying || selectionTidying ? 'true' : undefined}>
                <React.Suspense fallback={null}>
                {displayedNodesForRender.map((node) => {
                  if (DRAG_ISOLATION_TRIAL) return <DiagnosticEmptyNode key={node.id} node={node} readOnly={readOnly} />
                  const selected = selectedSet.has(node.id)
                  const dimmed =
                    !DISABLE_SELECTION_DIMMING_TRIAL &&
                    visibleSelectedNodeIds.length > 0 &&
                    !edgeVisibility.highlightedNodeIds.has(node.id) &&
                    hoveredConnectionTargetId !== node.id
                  const focusFlash = focusFlashNodeIds.has(node.id)
                  if (!shouldRenderFullNodeContent({ lightweightMode: lightweightNodeMode, selected, focusFlash, node, interactionActive: lightweightInteractionNodeId === node.id })) {
                    return (
                      <LightweightGenerationNode
                        key={node.id}
                        node={node}
                        selected={selected}
                        appear={appearNodeIds.has(node.id)}
                        dimmed={dimmed}
                        secondHop={edgeVisibility.secondHopNodeIds.has(node.id)}
                        readOnly={readOnly}
                        onSelect={selectNode}
                        onInteractionChange={setLightweightInteractionNodeId}
                      />
                    )
                  }
                  const NodeComponent = getGenerationNodeComponent(node.kind)
                  return (
                    <NodeComponent
                      key={node.id}
                      node={node}
                      selected={selected}
                      dimmed={dimmed}
                      secondHop={edgeVisibility.secondHopNodeIds.has(node.id)}
                      readOnly={readOnly}
                      focusFlash={focusFlash}
                      appear={appearNodeIds.has(node.id)}
                    />
                  )
                })}
                </React.Suspense>
              </div>
            </CanvasEdgeAutoPanContext.Provider>
            {!DRAG_ISOLATION_TRIAL && <CanvasConnectionHighlights nodes={displayedNodesForRender} highlightedNodeIds={edgeVisibility.highlightedNodeIds} zoom={zoom} linkFocus={linkFocus} />}
            {screenshotOverlay}

          </div>
            {selectedBounds && selectedCount > 1 && !readOnly && !canvasFocusMode ? (
              <CanvasSelectionToolbar
                selectedCount={selectedCount}
                selectedGroupCount={selectedGroupIds.length}
                anchor={selectionToolbarAnchor!}
                viewport={liveViewport}
                stageSize={stageSize}
                eligibleCount={production.eligibleCount}
                executionGroups={production.executionGroups}
                contactSheetCount={contactSheetCount}
                onGenerate={production.generate}
                onApplyModel={production.applyModel}
                onGroupSelectedNodes={handleGroupSelectedNodes}
                onUngroupSelectedNodes={handleUngroupSelectedNodes}
                onBuildContactSheet={handleBuildContactSheet}
                onClearSelection={clearSelection}
              />
            ) : null}
          {pointer.marqueeRect ? (
            <div
              className={cn(
                'generation-canvas-v2__marquee',
                'absolute z-[10] pointer-events-none',
                'border border-oxlyc-accent rounded-oxlyc-sm bg-oxlyc-accent-soft/40',
              )}
              style={{
                left: pointer.marqueeRect.left,
                top: pointer.marqueeRect.top,
                width: pointer.marqueeRect.width,
                height: pointer.marqueeRect.height,
              }}
              aria-hidden="true"
            />
          ) : null}
          {/* E.2C-24: 空状态 CTA（spec 决策 4）— 分类感知的引导按钮（组件抽出，R9） */}
          {nodes.length === 0 ? (
            <CanvasEmptyState
              activeCategoryId={activeCategoryId}
              onCreate={() => addNode({ kind: categoryDefaultCreationKind(activeCategoryId), position: { x: 240, y: 240 }, categoryId: activeCategoryId, select: true })}
            />
          ) : null}
          <CanvasNodeCreationMenus activeCategoryId={activeCategoryId} contextMenu={contextNodeMenu} connectionMenu={connectionCreateMenu}
            connectionKinds={connectionCreateKinds}
            onAddContextNode={handleAddContextNode} onAddConnectedNode={handleAddConnectedNode}
            onOpenConnectedChatAi={handleOpenConnectedChatAi}
            onAddConnectedDepthVideo={connectionCreateMenu && canDeriveDepthVideo(allNodes.find((node) => node.id === connectionCreateMenu.sourceNodeId)) ? handleAddConnectedDepthVideo : undefined}
            onUpload={(menu) => { setContextNodeMenu(null); contextUpload.open(menu) }} />
        </div>
        {!canvasFocusMode ? <CanvasNavigationStack
          stickerControl={stickerTool.toolbar}
          batchGenerateDock={!readOnly && selectedCount === 0 && nodes.length > 0 ? <CanvasBatchGenerateDock {...production} /> : null}
          readOnly={readOnly}
          nodes={nodes}
          selectedIds={selectedSet}
          zoom={zoom}
          zoomPercent={zoomPercent}
          offset={offset}
          stageSize={stageSize}
          minimapVisible={minimapVisible}
          onToggleMinimap={() => setMinimapVisible((visible) => !visible)}
          allEdgesVisible={edgeVisibility.allEdgesVisible}
          onToggleEdges={edgeVisibility.toggleEdges}
          onJumpToCanvasPoint={handleMinimapJump}
          onFitView={() => fitView(true)}
          onResetView={() => animateViewportTo(CANVAS_RESET_ZOOM, { x: 0, y: 0 }, 200)}
          onTidy={(mode) => tidy(mode, stageSize.width / Math.max(1, stageSize.height))}
          onZoomTo={handleZoomTo}
          canvasAppearance={canvasAppearance}
          onCanvasAppearanceChange={setCanvasAppearance}
          onAdjustBackgroundView={endTimeViewControl?.adjust}
          batchPlanOverlay={
            hasBatchPlanPreview ? (
              <React.Suspense fallback={null}>
                <BatchPlanOverlay />
              </React.Suspense>
            ) : null
          }
        /> : null}
        {!readOnly && <CanvasProjectAssetsSession />}
        <SelectionPromptSaveController nodes={allNodes} disabled={readOnly} />
        {!readOnly ? (
          <input ref={contextUpload.inputRef} className="hidden" type="file" accept={contextUpload.accept} multiple onChange={contextUpload.onChange} />
        ) : null}
      </div>
    </section>
  )
}
