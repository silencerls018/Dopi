import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from './generationCanvasGeometry'

type Viewport = { zoom: number; offset: { x: number; y: number } }

/** 空画布里用户刚建出的首个节点已在当前视口且被选中，不应再被“加载适应”拉回画布中心。 */
export function isInteractiveFirstNodeInsertion(
  nodes: readonly GenerationCanvasNode[],
  selectedNodeIds: readonly string[],
  zoom: number,
  offset: { x: number; y: number },
  rectWidth: number,
  rectHeight: number,
): boolean {
  return (
    nodes.length === 1 &&
    selectedNodeIds.length === 1 &&
    selectedNodeIds[0] === nodes[0].id &&
    anyNodeVisibleInViewport([...nodes], zoom, offset, rectWidth, rectHeight)
  )
}

/**
 * 当前视口是否框住了至少一个节点。用于「自愈式适应」：历史视口若停在空白处
 * （所有节点都在视口外），盲目恢复它会让用户以为「图全没了」——其实只是被平移挡住。
 */
export function anyNodeVisibleInViewport(
  nodes: GenerationCanvasNode[],
  zoom: number,
  offset: { x: number; y: number },
  rectWidth: number,
  rectHeight: number,
): boolean {
  if (!Number.isFinite(zoom) || zoom <= 0 || rectWidth <= 0 || rectHeight <= 0) return false
  const z = zoom
  return nodes.some((n) => {
    const { width: w, height: h } = getNodeSize(n)
    const left = n.position.x * z + offset.x
    const top = n.position.y * z + offset.y
    const right = (n.position.x + w) * z + offset.x
    const bottom = (n.position.y + h) * z + offset.y
    return right > 0 && left < rectWidth && bottom > 0 && top < rectHeight
  })
}

/**
 * 项目/分类首次加载时自动适应视图，让用户看到全局布局。
 * - 无历史视口 → 直接适应。
 * - 有历史视口但它框不住任何节点（图都在视口外、用户会误以为「图消失」）→ 自愈式适应。
 * - 正常的历史视口 → 保留用户位置，不打扰。
 * 每次 activeCategoryId 变化后重置，确保切换分类时也能触发。
 */
export function useAutoFitOnLoad(params: {
  nodes: GenerationCanvasNode[]
  selectedNodeIds: string[]
  activeCategoryId: string
  categoryViewports: Record<string, Viewport | undefined>
  fitView: () => void
  stageRef: React.RefObject<HTMLDivElement | null>
  stageSize: { width: number; height: number }
  zoomRef: React.MutableRefObject<number>
  offsetRef: React.MutableRefObject<{ x: number; y: number }>
}): boolean {
  const {
    nodes,
    selectedNodeIds,
    activeCategoryId,
    categoryViewports,
    fitView,
    stageRef,
    stageSize,
    zoomRef,
    offsetRef,
  } = params
  const [settledCategory, setSettledCategory] = React.useState<string | null>(null)
  React.useEffect(() => {
    // Kept-mounted workspaces can load a project behind the library/BOT view.
    // Wait for ResizeObserver to report real layout before fitting or settling.
    if (settledCategory === activeCategoryId || stageSize.width <= 0 || stageSize.height <= 0) return
    const tid = setTimeout(
      () => {
        const rect = stageRef.current?.getBoundingClientRect()
        if (!rect || rect.width <= 0 || rect.height <= 0) return
        const shows = anyNodeVisibleInViewport(nodes, zoomRef.current, offsetRef.current, rect.width, rect.height)
        if (
          isInteractiveFirstNodeInsertion(
            nodes,
            selectedNodeIds,
            zoomRef.current,
            offsetRef.current,
            rect.width,
            rect.height,
          )
        ) {
          setSettledCategory(activeCategoryId)
          return
        }
        if (nodes.length && (!categoryViewports[activeCategoryId] || !shows)) fitView()
        setSettledCategory(activeCategoryId)
      },
      nodes.length ? 350 : 0,
    ) // 等 DOM 完成布局；空画布不必延迟
    return () => clearTimeout(tid)
  }, [
    nodes,
    selectedNodeIds,
    categoryViewports,
    activeCategoryId,
    fitView,
    stageRef,
    stageSize.width,
    stageSize.height,
    zoomRef,
    offsetRef,
    settledCategory,
  ])
  return settledCategory === activeCategoryId
}
