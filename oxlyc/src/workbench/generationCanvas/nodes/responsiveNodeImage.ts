const DEFAULT_PREVIEW_PIXEL_BUDGET = 512

export function canUseResponsiveImagePreview(params: {
  fullSrc: string
  previewSrc?: string
  displayWidth?: number
  zoom: number
  devicePixelRatio?: number
  previewPixelBudget?: number
}): boolean {
  const fullSrc = params.fullSrc.trim()
  const previewSrc = params.previewSrc?.trim() || ''
  if (!fullSrc || !previewSrc || previewSrc === fullSrc) return false
  // Localized results can retain the provider's original URL in thumbnailUrl.
  // Never trade an available local image for a network request merely on zoom.
  // This is intentionally conservative: use a local preview when available.
  const localFull = /^(?:oxlyc-local:|file:|blob:|data:)/i.test(fullSrc)
  const remotePreview = /^(?:https?:)?\/\//i.test(previewSrc)
  if (localFull && remotePreview) return false

  const displayWidth = params.displayWidth || 0
  if (!Number.isFinite(displayWidth) || displayWidth <= 0) return false

  const zoom = Number.isFinite(params.zoom) && params.zoom > 0 ? params.zoom : 1
  const devicePixelRatio =
    Number.isFinite(params.devicePixelRatio) && (params.devicePixelRatio || 0) > 0
      ? params.devicePixelRatio!
      : 1
  const previewPixelBudget =
    Number.isFinite(params.previewPixelBudget) && (params.previewPixelBudget || 0) > 0
      ? params.previewPixelBudget!
      : DEFAULT_PREVIEW_PIXEL_BUDGET

  return displayWidth * zoom * devicePixelRatio <= previewPixelBudget
}
