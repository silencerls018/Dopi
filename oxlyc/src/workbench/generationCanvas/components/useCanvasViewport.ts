import React from 'react'
import { useWorkbenchStore } from '../../workbenchStore'
import { createInitialViewport, getNodeSize } from './generationCanvasGeometry'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { inlineComposerSideOutset } from '../nodes/inlineComposerLayout'
import { CanvasSpatialIndex } from './canvasSpatialIndex'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { retainCanvasNodes } from './canvasNodeRetention'
import { publishCanvasMediaZoom } from '../nodes/canvasMediaZoom'
import { DRAG_ISOLATION_TRIAL } from './dragIsolationTrial'
import { registerInsertionViewport } from '../store/insertionViewport'
import { useCanvasLiveViewport } from './useCanvasLiveViewport'

// 从 GenerationCanvas（顶死 800 行的 god-component）抽出的视口 + 虚拟化子系统：
// pan/zoom 状态、按分类记忆/恢复视口、stage 尺寸观测、视口 AABB 裁剪可见节点/边。
// 纯机械抽取——逻辑与抽取前逐字一致，只为给壳组件腾出 headroom（规则 9/12）。
//
// 视口裁剪必须与节点总数无关：哪怕只有两张媒体卡，只要它们在无限画布上相隔很远，
// 把两者同时留在带 transform 的层里也会把合成层边界撑得巨大，触发 Chromium tile budget。
// overscan 用屏幕像素表达，缩放后换算回画布坐标，保证各档 zoom 下预加载距离一致。
const VIRTUALIZATION_OVERSCAN_SCREEN_PX = 320

export function getVisibleCanvasNodesForRender(params: {
  nodes: GenerationCanvasNode[]
  zoom: number
  offset: { x: number; y: number }
  stageSize: { width: number; height: number }
  overscanScreens?: number
}): GenerationCanvasNode[] {
  const { nodes, zoom, offset, stageSize } = params
  if (stageSize.width === 0 || stageSize.height === 0) return []
  const z = zoom || 1
  const marginX = params.overscanScreens === undefined ? VIRTUALIZATION_OVERSCAN_SCREEN_PX : stageSize.width * params.overscanScreens
  const marginY = params.overscanScreens === undefined ? VIRTUALIZATION_OVERSCAN_SCREEN_PX : stageSize.height * params.overscanScreens
  const viewLeft = (-offset.x - marginX) / z
  const viewTop = (-offset.y - marginY) / z
  const viewRight = (-offset.x + stageSize.width + marginX) / z
  const viewBottom = (-offset.y + stageSize.height + marginY) / z
  return nodes.filter((node) => {
    const nx = node.position.x
    const ny = node.position.y
    const { width: nw, height: nh } = getNodeSize(node)
    const outset = inlineComposerSideOutset(node)
    return nx + nw + outset >= viewLeft && nx - outset <= viewRight && ny + nh >= viewTop && ny <= viewBottom
  })
}

/** Preserve the render list when a camera movement hasn't changed its contents.
 * Compare node identities as well as IDs so progress, media and edits stay live. */
export function createVisibleCanvasNodesSelector(): typeof getVisibleCanvasNodesForRender {
  let previous: GenerationCanvasNode[] = []
  let indexedNodes: GenerationCanvasNode[] | undefined
  const index = new CanvasSpatialIndex()
  let indexedPinned = useCanvasComposerPreference.getState().pinned
  let cached: Parameters<typeof getVisibleCanvasNodesForRender>[0] | undefined
  return (params) => {
    const pinned = useCanvasComposerPreference.getState().pinned
    const margin = params.overscanScreens === undefined ? VIRTUALIZATION_OVERSCAN_SCREEN_PX : Math.min(params.stageSize.width, params.stageSize.height) * params.overscanScreens
    if (cached && cached.nodes === params.nodes && indexedPinned === pinned && cached.zoom === params.zoom && cached.overscanScreens === params.overscanScreens && cached.stageSize.width === params.stageSize.width && cached.stageSize.height === params.stageSize.height && Math.abs(cached.offset.x - params.offset.x) < margin / 2 && Math.abs(cached.offset.y - params.offset.y) < margin / 2) return previous
    cached = params
    let next: GenerationCanvasNode[]
    if (params.nodes.length < 128) {
      if (indexedNodes) { index.update([]); indexedNodes = undefined }
      next = getVisibleCanvasNodesForRender(params)
    }
    else {
      if (indexedNodes !== params.nodes || indexedPinned !== pinned) { index.update(params.nodes); indexedNodes = params.nodes; indexedPinned = pinned }
      const { zoom, offset, stageSize } = params
      const z = zoom || 1
      const marginX = params.overscanScreens === undefined ? VIRTUALIZATION_OVERSCAN_SCREEN_PX : stageSize.width * params.overscanScreens
      const marginY = params.overscanScreens === undefined ? VIRTUALIZATION_OVERSCAN_SCREEN_PX : stageSize.height * params.overscanScreens
      next = stageSize.width === 0 || stageSize.height === 0 ? [] : index.query({
        left: (-offset.x - marginX) / z, top: (-offset.y - marginY) / z,
        right: (-offset.x + stageSize.width + marginX) / z, bottom: (-offset.y + stageSize.height + marginY) / z,
      })
    }
    indexedPinned = pinned
    if (next.length === previous.length && next.every((node, index) => node === previous[index])) return previous
    previous = next
    return next
  }
}

export function useCanvasViewport(activeCategoryId: string, nodes: GenerationCanvasNode[]) {
  // Pan/zoom state
  const initialViewport = React.useMemo(() => createInitialViewport(), [])
  const rememberCategoryViewport = useWorkbenchStore((state) => state.rememberCategoryViewport)
  const categoryViewports = useWorkbenchStore((state) => state.categoryViewports)
  // Phase E3: each graph-canvas category preserves its own zoom + offset
  const seedViewport = React.useMemo(() => {
    const remembered = categoryViewports[activeCategoryId]
    return remembered || initialViewport
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryId])
  const { viewport, liveViewport, setViewport, resetViewport, readViewport, cancelViewport, stageRef, canvasLayerRef, zoomRef, offsetRef } = useCanvasLiveViewport(seedViewport)
  const zoom = viewport.zoom
  const offset = viewport.offset
  const lastCategoryRef = React.useRef(activeCategoryId)
  React.useLayoutEffect(() => {
    if (lastCategoryRef.current === activeCategoryId) return
    rememberCategoryViewport(lastCategoryRef.current, readViewport()) // save the live outgoing camera
    const next = categoryViewports[activeCategoryId] || initialViewport // load incoming
    resetViewport({ zoom: next.zoom, offset: next.offset })
    lastCategoryRef.current = activeCategoryId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryId])
  const [stageSize, setStageSize] = React.useState<{ width: number; height: number }>({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    // 切画布时首帧就需要可见节点范围，后续由 ResizeObserver 处理显隐、缩放及窗口变化。
    const update = () => {
      const width = el.clientWidth
      const height = el.clientHeight
      setStageSize(previous => previous.width === width && previous.height === height ? previous : { width, height })
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [stageRef])
  const selectVisibleNodes = React.useMemo(createVisibleCanvasNodesSelector, [])
  const visibleNodes = React.useMemo(() => {
    return selectVisibleNodes({ nodes, zoom, offset, stageSize })
  }, [nodes, zoom, offset, stageSize, selectVisibleNodes])
  const canvasIdentity = useProjectCanvasStore((state) => `${state.projectId}:${state.activeCanvasId}`)
  React.useLayoutEffect(() => () => cancelViewport(), [cancelViewport, activeCategoryId, canvasIdentity])
  const retention = React.useMemo(() => ({ key: `${activeCategoryId}:${canvasIdentity}`, current: new Map<string, number>() }), [activeCategoryId, canvasIdentity])
  const retentionLookup = React.useMemo(() => new Map(nodes.map((node, order) => [node.id, { node, order }])), [nodes])
  const [expiryTick, refreshExpiry] = React.useReducer((value: number) => value + 1, 0)
  const retained = React.useMemo(() => {
    // Expiry ticks recompute against wall time even when the camera is stationary.
    void expiryTick
    if (DRAG_ISOLATION_TRIAL) return null
    return retainCanvasNodes({ nodes, lookup: retentionLookup, visible: visibleNodes, previous: retention.current, now: Date.now(), zoom, offset, stageSize })
  }, [nodes, retentionLookup, visibleNodes, retention, zoom, offset, stageSize, expiryTick])
  React.useLayoutEffect(() => {
    if (retained) retention.current = retained.deadlines
  }, [retained, retention])
  React.useEffect(() => {
    if (retained?.nextExpiry == null) return
    const timer = window.setTimeout(refreshExpiry, Math.max(1, retained.nextExpiry - Date.now()))
    return () => window.clearTimeout(timer)
  }, [retained])
  // Retention may assemble the same visible + warm nodes on successive camera
  // snapshots. Preserve list identity so layers and edge membership stay memoized.
  const stabilizeNodes = React.useMemo(() => {
    let previous: GenerationCanvasNode[] = []
    return (next: GenerationCanvasNode[]) => {
      if (next.length !== previous.length || next.some((node, index) => node !== previous[index])) previous = next
      return previous
    }
  }, [])
  const visibleNodesForRender = stabilizeNodes(retained?.nodes ?? visibleNodes)
  React.useLayoutEffect(() => {
    const stage = stageRef.current
    if (zoom < 0.15) stage?.setAttribute('data-canvas-overview', 'true')
    else stage?.removeAttribute('data-canvas-overview')
    publishCanvasMediaZoom(zoom, retention.key)
  }, [zoom, retention.key, stageRef])
  // 边与节点使用同一个可见集；小图同样可能被极远坐标撑大，不能再按数量豁免。
  const visibleEdgeNodeIds = React.useMemo(
    () => new Set(visibleNodesForRender.map((node) => node.id)),
    [visibleNodesForRender],
  )

  // Refs so drag-connection effect can read latest values without re-subscribing
  const stageSizeRef = React.useRef(stageSize)
  stageSizeRef.current = stageSize

  React.useLayoutEffect(() => registerInsertionViewport(categoryId => {
    const stage = stageRef.current
    const z = zoomRef.current
    if (categoryId !== activeCategoryId || !stage || z <= 0 || !stage.clientWidth || !stage.clientHeight) return undefined
    const inset = 24
    return {
      x: (inset - offsetRef.current.x) / z,
      y: (inset - offsetRef.current.y) / z,
      width: Math.max(1, stage.clientWidth - inset * 2) / z,
      height: Math.max(1, stage.clientHeight - inset * 2) / z,
    }
  }), [activeCategoryId, offsetRef, stageRef, zoomRef])

  return {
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
  }
}
