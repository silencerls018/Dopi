import { canvasZoomRange } from '../../../../../../electron/shared/canvasControl'

/**
 * Translate the camera along its viewing axis. Log spacing makes each wheel notch
 * comparable; pulling back is shallower so the frustum stays inside the light field.
 * There is no accumulated wheel impulse, extra tween or change to the board transform.
 */
export function nebulaCameraDepth(time: number, viewportZoom: number) {
  const safe = Number.isFinite(viewportZoom) && viewportZoom > 0 ? viewportZoom : 1
  const zoom = Math.max(canvasZoomRange.min, Math.min(canvasZoomRange.max, safe))
  const stops = Math.log2(zoom)
  const pullBack = Math.min(0, stops) / Math.log2(canvasZoomRange.min)
  const drift = -0.147 * Math.sin(0.125 * time - 0.49) + 0.024 * Math.cos(0.076 * time)
  return 2.435 + drift * (1 - 0.72 * pullBack) - 0.415 * Math.max(0, stops) + 0.3 * pullBack
}
