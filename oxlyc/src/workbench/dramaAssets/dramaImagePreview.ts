export type DramaImagePreview = { url: string; label: string; assetId?: string; sourceName?: string }

export function getDramaImagePreview(target: Element): DramaImagePreview | null {
  if (target.closest('[inert], .drama-tags')) return null
  const marker = target.closest<HTMLElement>('[data-drama-preview-src]')
  const url = marker?.dataset.dramaPreviewSrc
  if (!url) return null
  return { url, label: marker.dataset.dramaPreviewLabel || '资产图片',
    assetId: marker.dataset.dramaPreviewAsset, sourceName: marker.dataset.dramaPreviewName }
}

export function resolveDramaImagePreview(target: Element, open: (preview: DramaImagePreview) => void) {
  const preview = getDramaImagePreview(target)
  return preview ? () => open(preview) : null
}
