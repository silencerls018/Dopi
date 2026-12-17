// 画布纯几何 / 视口辅助函数——从 GenerationCanvas.tsx 抽出（规则 9/12：给巨壳减重）。
// 几何计算无副作用；节点占位经统一尺寸函数读取全局参数框常驻偏好，不访问 DOM。

import { COLLAPSED_GROUP_HEIGHT, COLLAPSED_GROUP_WIDTH, GROUP_BOX_LABEL_HEIGHT, GROUP_BOX_PADDING } from '../../../../electron/shared/canvasWorkflowLayout'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { getNodeSize as getNominalNodeSize } from '../model/generationNodeKinds'
import { resolveNodeFootprintSize } from '../nodes/nodeSizing'
import { usesInlineNodeComposer } from '../nodes/inlineComposerLayout'
import type { CanvasGroupBox } from './GroupFrame'
import { getGroupDepth, getGroupDescendantNodeIds, groupLayoutLocks } from '../model/groupHierarchy'

// getNodeSize 的真相源在 model 层（generationNodeKinds），跨 store/components/fixation 共用。
// 这里重导出，让既有 components 调用方 import 路径不变（从 ./generationCanvasGeometry）。
export function getNodeSize(node: Pick<GenerationCanvasNode, 'kind' | 'size' | 'meta' | 'categoryId' | 'renderKind' | 'result'>): { width: number; height: number } {
  return usesInlineNodeComposer(node) ? resolveNodeFootprintSize(node) : getNominalNodeSize(node)
}

const WHEEL_ZOOM_FACTOR = 1.24
const WHEEL_ZOOM_DELTA = 120
const WHEEL_LINE_HEIGHT = 16
const WHEEL_PAGE_HEIGHT = 800

export type WheelZoomEvent = Pick<WheelEvent, 'deltaMode' | 'deltaY'>

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function getWheelZoomFactor(event: WheelZoomEvent): number {
  const deltaModeMultiplier = event.deltaMode === 1
    ? WHEEL_LINE_HEIGHT
    : event.deltaMode === 2
      ? WHEEL_PAGE_HEIGHT
      : 1
  const deltaPixels = clampNumber(event.deltaY * deltaModeMultiplier, -WHEEL_ZOOM_DELTA, WHEEL_ZOOM_DELTA)
  return Math.pow(WHEEL_ZOOM_FACTOR, -deltaPixels / WHEEL_ZOOM_DELTA)
}

export function createInitialViewport(): { zoom: number; offset: { x: number; y: number } } {
  if (typeof window !== 'undefined' && window.innerWidth < 700) {
    return {
      zoom: 0.86,
      offset: { x: -20, y: -220 },
    }
  }
  return {
    zoom: 1,
    offset: { x: 0, y: 0 },
  }
}

export function getSelectedBounds(nodes: readonly GenerationCanvasNode[], selectedNodeIds: readonly string[]): {
  minX: number
  minY: number
  width: number
  height: number
} | null {
  const selected = new Set(selectedNodeIds)
  const selectedNodes = nodes.filter((node) => selected.has(node.id))
  if (!selectedNodes.length) return null
  const minX = Math.min(...selectedNodes.map((node) => node.position.x))
  const minY = Math.min(...selectedNodes.map((node) => node.position.y))
  const selectedNodeSizes = selectedNodes.map((node) => ({ node, size: resolveNodeFootprintSize(node) }))
  const maxX = Math.max(...selectedNodeSizes.map(({ node, size }) => node.position.x + size.width))
  const maxY = Math.max(...selectedNodeSizes.map(({ node, size }) => node.position.y + size.height))
  return {
    minX,
    minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  }
}

export function centerNodeOffset(node: GenerationCanvasNode, stageSize: { width: number; height: number }, zoom: number): { x: number; y: number } {
  const size = getNodeSize(node)
  return {
    x: Math.round(stageSize.width / 2 - (node.position.x + size.width / 2) * zoom),
    y: Math.round(stageSize.height / 2 - (node.position.y + size.height / 2) * zoom),
  }
}

export function getCanvasGroupBoxes(groups: readonly NodeGroup[], nodes: readonly GenerationCanvasNode[]): CanvasGroupBox[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const locks = groupLayoutLocks({ groups, nodes })
  const boxes = groups.flatMap<CanvasGroupBox>((group) => {
    // A collapsed ancestor owns its descendants' single visible card.
    let parentId = group.parentGroupId
    const visited = new Set([group.id])
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId)
      const parent = groups.find(candidate => candidate.id === parentId)
      if (parent?.collapsed) return []
      parentId = parent?.parentGroupId
    }
    const members = getGroupDescendantNodeIds(group.id, groups).flatMap((nodeId) => {
      const node = nodeById.get(nodeId)
      return node && (node.categoryId || 'shots') === group.categoryId ? [node] : []
    })
    // 单节点不构成可见分组。旧项目里已经落盘的单成员子组继续保留关系数据，
    // 但不再画框/标题；其父场次组仍会通过后代成员正常包住该节点。
    if (members.length < 2) return []
    const minX = Math.min(...members.map((node) => node.position.x))
    const minY = Math.min(...members.map((node) => node.position.y))
    const memberSizes = members.map((node) => ({ node, size: resolveNodeFootprintSize(node) }))
    const maxX = Math.max(...memberSizes.map(({ node, size }) => node.position.x + size.width))
    const maxY = Math.max(...memberSizes.map(({ node, size }) => node.position.y + size.height))
    const lock = locks.byGroup.get(group.id)
    const expandedBox = {
      group,
      parentLocked: Boolean(lock && lock.id !== group.id),
      left: minX - GROUP_BOX_PADDING,
      top: minY - GROUP_BOX_PADDING - GROUP_BOX_LABEL_HEIGHT,
      width: maxX - minX + GROUP_BOX_PADDING * 2,
      height: maxY - minY + GROUP_BOX_PADDING * 2 + GROUP_BOX_LABEL_HEIGHT,
      memberCount: members.length,
      depth: getGroupDepth(group, groups),
      hasChildren: groups.some((candidate) => candidate.parentGroupId === group.id),
    }
    if (!group.collapsed) return [expandedBox]
    return [{
      ...expandedBox,
      width: COLLAPSED_GROUP_WIDTH,
      height: COLLAPSED_GROUP_HEIGHT,
    }]
  }).sort((a, b) => a.depth - b.depth)
  // Reserve a distinct row for each visible ancestor, even when the first
  // child and its parent have identical left/top member coordinates.
  const byId = new Map(boxes.map(box => [box.group.id, box]))
  for (let i = boxes.length - 1; i >= 0; --i) {
    const child = boxes[i]
    const parent = child.group.parentGroupId && byId.get(child.group.parentGroupId)
    if (!parent) continue
    parent.headerRows = Math.max(parent.headerRows ?? 0, (child.headerRows ?? 0) + 1)
  }
  return boxes
}

export function getCollapsedGroupNodeIds(groups: readonly NodeGroup[]): Set<string> {
  const ids = new Set<string>()
  groups.forEach((group) => {
    if (group.collapsed) {
      getGroupDescendantNodeIds(group.id, groups).forEach((nodeId) => ids.add(nodeId))
    }
  })
  return ids
}

// 点阵 LOD：屏上间距=基准*zoom。缩小到间隔低于舒适下限时把网格步长翻倍一档，
// 让屏上点距恒定落在 [MIN, MIN*2)——否则双击缩到 0.2 时点阵变 4.8px 密集地毯。
export const CANVAS_BACKGROUND_GRID_BASE_PX = 24
export const CANVAS_BACKGROUND_GRID_MIN_SCREEN_PX = 14

export function canvasBackgroundGridSize(zoom: number): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  let size = CANVAS_BACKGROUND_GRID_BASE_PX * safeZoom
  while (size < CANVAS_BACKGROUND_GRID_MIN_SCREEN_PX) size *= 2
  return size
}
