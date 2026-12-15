import { canvasZoomRange } from '../../../../electron/shared/canvasControl'
export const CANVAS_MIN_ZOOM = canvasZoomRange.min
export const CANVAS_RESET_ZOOM = 1
export const CANVAS_DOUBLE_CLICK_ZOOM = 2

type Point = { x: number; y: number }

/**
 * 双击空白画布时，把命中的画布坐标移到视口中心，在 200% 与最小倍率间切换。
 */
export function resolveCanvasDoubleClickViewport(input: {
  currentZoom: number
  currentOffset: Point
  stagePoint: Point
  stageSize: { width: number; height: number }
}): { zoom: number; offset: Point } {
  const currentZoom = input.currentZoom || CANVAS_RESET_ZOOM
  const canvasPoint = {
    x: (input.stagePoint.x - input.currentOffset.x) / currentZoom,
    y: (input.stagePoint.y - input.currentOffset.y) / currentZoom,
  }
  const zoom = Math.abs(currentZoom - CANVAS_DOUBLE_CLICK_ZOOM) < 0.001
    ? CANVAS_MIN_ZOOM
    : CANVAS_DOUBLE_CLICK_ZOOM

  return {
    zoom,
    offset: {
      x: input.stageSize.width / 2 - canvasPoint.x * zoom,
      y: input.stageSize.height / 2 - canvasPoint.y * zoom,
    },
  }
}
