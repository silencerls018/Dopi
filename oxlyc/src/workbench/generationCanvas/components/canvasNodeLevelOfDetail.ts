import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

export const LIGHTWEIGHT_NODE_RENDER_THRESHOLD = 80
export const LIGHTWEIGHT_NODE_ZOOM_THRESHOLD = 0.55
export const COMPACT_DETAILS_ZOOM = 0.4

// Keep the full node mounted. This tier only simplifies raster effects when
// many cards actually share the viewport, including the first frame on return.
export function isDenseCanvasOverview(renderedCount: number, zoom: number): boolean {
  return renderedCount > LIGHTWEIGHT_NODE_RENDER_THRESHOLD && zoom < COMPACT_DETAILS_ZOOM
}

export function shouldUseLightweightNodeRendering(nodeCount: number, zoom: number): boolean {
  return nodeCount > LIGHTWEIGHT_NODE_RENDER_THRESHOLD && zoom < LIGHTWEIGHT_NODE_ZOOM_THRESHOLD
}

export function shouldRenderFullNodeContent(input: {
  lightweightMode: boolean
  selected: boolean
  focusFlash: boolean
  node?: Pick<GenerationCanvasNode, 'kind' | 'result'>
  interactionActive?: boolean
}): boolean {
  if (!input.lightweightMode) return true
  // Tool bodies own editor sessions/dialogs. A zoom change must not dispose them.
  if (input.node && (['comfyui', 'cthink', 'whiteboard', 'panorama', 'scene3d', 'model3d'].includes(input.node.kind) || input.node.result?.type === 'model3d')) return true
  // Keep the pointer owner mounted until release; selecting an overview card
  // must not replace its DOM halfway through the first drag.
  if (input.interactionActive) return false
  return input.selected || input.focusFlash
}
