export const AUTO_HIDE_CANVAS_EDGES_ZOOM = 0.45

export type CanvasEdgeVisibilityPreference = 'auto' | 'shown' | 'hidden'
export type CanvasEdgeDisplayMode = 'all' | 'incident' | 'hidden'

export function resolveCanvasEdgeDisplayMode({
  preference,
  zoom,
  selectedNodeCount,
}: {
  preference: CanvasEdgeVisibilityPreference
  zoom: number
  selectedNodeCount: number
}): CanvasEdgeDisplayMode {
  if (preference === 'hidden') return 'hidden'
  if (preference === 'shown') return 'all'
  if (zoom > AUTO_HIDE_CANVAS_EDGES_ZOOM) return 'all'
  return selectedNodeCount > 0 ? 'incident' : 'hidden'
}

export function nextCanvasEdgeVisibilityPreference(mode: CanvasEdgeDisplayMode): CanvasEdgeVisibilityPreference {
  return mode === 'all' ? 'hidden' : 'shown'
}
