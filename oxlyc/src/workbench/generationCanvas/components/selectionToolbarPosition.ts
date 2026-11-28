import type { CanvasViewport } from './canvasViewportCommitter'

/** Screen-space controls remain readable while the selected world-space nodes shrink. */
export function selectionToolbarPosition(
  anchor: { centerX: number; top: number; headerBottom: number },
  viewport: CanvasViewport,
  stage: { width: number; height: number },
  toolbar: { width: number; height: number },
): { x: number; y: number } {
  const margin = 8
  const x = anchor.centerX * viewport.zoom + viewport.offset.x - toolbar.width / 2
  const above = anchor.top * viewport.zoom + viewport.offset.y - toolbar.height - margin
  // When the group title reaches the top edge, place the toolbar below the title.
  const y = above >= margin ? above : Math.max(margin, anchor.headerBottom * viewport.zoom + viewport.offset.y + margin)
  return {
    x: Math.max(margin, Math.min(x, stage.width - toolbar.width - margin)),
    y: Math.max(margin, Math.min(y, stage.height - toolbar.height - margin)),
  }
}
