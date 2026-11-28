export type PreviewSize = { width: number; height: number }
export type PreviewPoint = { x: number; y: number }
export type ImagePreviewTransform = PreviewPoint & { scale: number }

/** 100% maps one source pixel to one display pixel, including Windows DPI scaling. */
export function imagePreviewScales(image: PreviewSize, viewport: PreviewSize, pixelRatio = 1): { fit: number; native: number; max: number } {
  const native = 1 / Math.max(1, pixelRatio)
  const fit = Math.min(native, Math.max(1, viewport.width - 24) / image.width, Math.max(1, viewport.height - 24) / image.height)
  return { fit, native, max: native * 8 }
}

export function fitImagePreview(scale: number): ImagePreviewTransform {
  return { scale, x: 0, y: 0 }
}

/** Allow movement through the letterbox too, while keeping enough image visible to grab. */
export function boundImagePreview(view: ImagePreviewTransform, image: PreviewSize, viewport: PreviewSize): ImagePreviewTransform {
  const limit = (imageLength: number, viewportLength: number) =>
    (imageLength + viewportLength) / 2 - Math.min(64, imageLength, viewportLength)
  const x = Math.max(0, limit(image.width * view.scale, viewport.width))
  const y = Math.max(0, limit(image.height * view.scale, viewport.height))
  return { ...view, x: Math.max(-x, Math.min(x, view.x)), y: Math.max(-y, Math.min(y, view.y)) }
}

/** Anchor is relative to viewport centre; the source pixel below it stays stationary. */
export function zoomImagePreview(view: ImagePreviewTransform, scale: number, anchor: PreviewPoint): ImagePreviewTransform {
  const ratio = scale / view.scale
  return { scale, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio }
}

export function imagePreviewWheelFactor(deltaY: number, deltaMode: number, viewportHeight: number): number {
  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? viewportHeight : 1)
  return Math.exp(-Math.max(-300, Math.min(300, pixels)) * 0.002)
}
