import type { CanvasViewport } from './canvasViewportCommitter'

export type SelectionToolbarAnchor = {
  centerX: number
  top: number
  bottom: number
  headerBottom: number
  headerRows?: number
}

/** Screen-space controls remain readable while the selected world-space nodes shrink. */
export function selectionToolbarPosition(
  anchor: SelectionToolbarAnchor,
  viewport: CanvasViewport,
  stage: { width: number; height: number },
  toolbar: { width: number; height: number },
  navigationBottom = 0,
): { x: number; y: number } {
  const margin = 8
  const top = Math.max(0, navigationBottom) + margin
  const x = anchor.centerX * viewport.zoom + viewport.offset.x - toolbar.width / 2
  const overhang = Math.max(0, (anchor.headerRows ?? 0) * 40 - 26 * viewport.zoom)
  const above = anchor.top * viewport.zoom + viewport.offset.y - overhang - toolbar.height - margin
  // Prefer the opposite edge when the toolbar would cover the first selected row.
  const below = anchor.bottom * viewport.zoom + viewport.offset.y + margin
  const fitsBelow = below >= top && below + toolbar.height + margin <= stage.height
  const fallback = Math.max(top, anchor.headerBottom * viewport.zoom + viewport.offset.y + margin)
  const y = above >= top ? above : fitsBelow ? below : fallback
  return {
    x: Math.max(margin, Math.min(x, stage.width - toolbar.width - margin)),
    y: Math.max(margin, Math.min(y, stage.height - toolbar.height - margin)),
  }
}
