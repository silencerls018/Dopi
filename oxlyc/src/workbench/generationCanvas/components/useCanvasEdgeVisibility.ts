import React from 'react'
import type { GenerationCanvasEdge } from '../model/generationCanvasTypes'
import {
  nextCanvasEdgeVisibilityPreference,
  resolveCanvasEdgeDisplayMode,
  type CanvasEdgeVisibilityPreference,
} from './canvasEdgeVisibility'
import { canvasSelectionHops } from './canvasSelectionHops'

export function useCanvasEdgeVisibility({
  zoom,
  edges,
  edgesForRender,
  selectedNodeIds,
  showFocusDepth = false,
}: {
  zoom: number
  edges: GenerationCanvasEdge[]
  edgesForRender: GenerationCanvasEdge[]
  selectedNodeIds: string[]
  showFocusDepth?: boolean
}) {
  const [preference, setPreference] = React.useState<CanvasEdgeVisibilityPreference>('shown')
  const displayMode = resolveCanvasEdgeDisplayMode({
    preference,
    zoom,
    selectedNodeCount: selectedNodeIds.length,
  })
  const selected = React.useMemo(() => new Set(selectedNodeIds), [selectedNodeIds])
  const displayedEdges = React.useMemo(() => {
    if (displayMode === 'all') return edgesForRender
    if (displayMode === 'hidden') return []
    return edgesForRender.filter((edge) => selected.has(edge.source) || selected.has(edge.target))
  }, [displayMode, edgesForRender, selected])
  // 聚焦范围由当前画布的完整连线决定，缩放、裁剪或隐藏连线不改变节点关系。
  const { highlightedNodeIds, secondHopNodeIds } = React.useMemo(
    () => canvasSelectionHops(edges, selected, showFocusDepth),
    [edges, selected, showFocusDepth],
  )
  const toggleEdges = React.useCallback(() => {
    setPreference(nextCanvasEdgeVisibilityPreference(displayMode))
  }, [displayMode])
  return { displayedEdges, highlightedNodeIds, secondHopNodeIds, manuallyHidden: preference === 'hidden', allEdgesVisible: displayMode === 'all', toggleEdges }
}
