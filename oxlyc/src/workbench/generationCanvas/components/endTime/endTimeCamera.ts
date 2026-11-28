export interface EndTimeViewport {
  x: number
  y: number
  zoom: number
}

export interface EndTimeViewportBinding {
  viewport: EndTimeViewport
  anchor: EndTimeViewport | null
  knownFields: number
}

export interface EndTimeCameraTarget {
  distance: number
  /** Fractions of the visible width/height, positive right/down. */
  panX: number
  panY: number
}

export const END_TIME_DEFAULT_DISTANCE = 18.3
export const END_TIME_MIN_DISTANCE = 9.6
export const END_TIME_MAX_DISTANCE = 38
const PAN_RESPONSE = .24
const MAX_PAN_FRACTION = .22

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function createEndTimeViewportBinding(): EndTimeViewportBinding {
  return { viewport: { x: 0, y: 0, zoom: 1 }, anchor: null, knownFields: 0 }
}

/** The first complete live snapshot is neutral, including projects opened at a non-default zoom. */
export function updateEndTimeViewportBinding(
  previous: EndTimeViewportBinding,
  patch: Partial<EndTimeViewport>,
): EndTimeViewportBinding {
  const viewport = { ...previous.viewport }
  let knownFields = previous.knownFields
  if (typeof patch.x === 'number' && Number.isFinite(patch.x)) {
    viewport.x = patch.x
    knownFields |= 1
  }
  if (typeof patch.y === 'number' && Number.isFinite(patch.y)) {
    viewport.y = patch.y
    knownFields |= 2
  }
  if (typeof patch.zoom === 'number' && Number.isFinite(patch.zoom) && patch.zoom > 0) {
    viewport.zoom = patch.zoom
    knownFields |= 4
  }
  return {
    viewport,
    knownFields,
    anchor: previous.anchor ?? (knownFields === 7 ? { ...viewport } : null),
  }
}

/** Manual dolly and canvas zoom compose multiplicatively; pan remains measured in screen space. */
export function resolveEndTimeCameraTarget({ binding, width, height, manualDistance, canvasMode }: {
  binding: EndTimeViewportBinding
  width: number
  height: number
  manualDistance: number
  canvasMode: boolean
}): EndTimeCameraTarget {
  const w = Number.isFinite(width) && width > 0 ? width : 1
  const h = Number.isFinite(height) && height > 0 ? height : 1
  const baseDistance = Number.isFinite(manualDistance) && manualDistance > 0
    ? manualDistance : END_TIME_DEFAULT_DISTANCE
  const anchor = canvasMode ? binding.anchor : null
  const ratio = anchor ? clamp(binding.viewport.zoom / anchor.zoom, 1 / 4096, 4096) : 1
  const distance = clamp(baseDistance / Math.sqrt(ratio) * (w / h < .85 ? 1.15 : 1), END_TIME_MIN_DISTANCE, END_TIME_MAX_DISTANCE)
  if (!anchor) return { distance, panX: 0, panY: 0 }

  // Follow the canvas point initially at stage center. Zooming around that center must not add pan.
  const dx = binding.viewport.x - anchor.x * ratio + w * .5 * (ratio - 1)
  const dy = binding.viewport.y - anchor.y * ratio + h * .5 * (ratio - 1)
  const panX = clamp(Number.isNaN(dx) ? 0 : dx / w * PAN_RESPONSE, -MAX_PAN_FRACTION, MAX_PAN_FRACTION)
  const panY = clamp(Number.isNaN(dy) ? 0 : dy / h * PAN_RESPONSE, -MAX_PAN_FRACTION, MAX_PAN_FRACTION)
  return { distance, panX, panY }
}
