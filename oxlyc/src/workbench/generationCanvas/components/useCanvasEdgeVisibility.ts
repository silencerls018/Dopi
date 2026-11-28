import React from 'react'
import type { GenerationCanvasEdge } from '../model/generationCanvasTypes'
import {
  nextCanvasEdgeVisibilityPreference,
  resolveCanvasEdgeDisplayMode,
  type CanvasEdgeVisibilityPreference,
} from './canvasEdgeVisibility'

export function useCanvasEdgeVisibility({
  zoom,
  edges,
  edgesForRender,
  selectedNodeIds,
}: {
  zoom: number
  edges: GenerationCanvasEdge[]
  edgesForRender: GenerationCanvasEdge[]
  selectedNodeIds: string[]
}) {
  const [preference, setPreference] = React.useState<CanvasEdgeVisibilityPreference>('auto')
  const displayMode = resolveCanvasEdgeDisplayMode({
    preference,
    zoom,
    selectedNodeCount: selectedNodeIds.length,
  })
  const displayedEdges = React.useMemo(() => {
    if (displayMode === 'all') return edgesForRender
    if (displayMode === 'hidden') return []
    const selected = new Set(selectedNodeIds)
    return edgesForRender.filter((edge) => selected.has(edge.source) || selected.has(edge.target))
  }, [displayMode, edgesForRender, selectedNodeIds])
  const highlightedNodeIds = React.useMemo(() => {
    // 关联节点描边是选中反馈，不属于「缩小时自动隐藏连线」的降载策略。
    // 因此无论当前缩放级别或连线显隐偏好如何，都应持续标出选中节点及其一跳邻居。
    if (!selectedNodeIds.length) return new Set<string>()
    const selected = new Set(selectedNodeIds)
    const highlighted = new Set(selectedNodeIds)
    edges.forEach((edge) => {
      if (!selected.has(edge.source) && !selected.has(edge.target)) return
      highlighted.add(edge.source)
      highlighted.add(edge.target)
    })
    return highlighted
  }, [edges, selectedNodeIds])
  const toggleEdges = React.useCallback(() => {
    setPreference(nextCanvasEdgeVisibilityPreference(displayMode))
  }, [displayMode])
  return { displayedEdges, highlightedNodeIds, allEdgesVisible: displayMode === 'all', toggleEdges }
}
