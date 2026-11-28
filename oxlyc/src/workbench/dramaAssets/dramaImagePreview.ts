export type DramaImagePreview = { url: string; label: string }

export function resolveDramaImagePreview(target: Element, open: (preview: DramaImagePreview) => void) {
  if (target.closest('[inert], .drama-tags, .drama-grip, [data-dragging="true"]')) return null
  const marker = target.closest<HTMLElement>('[data-drama-preview-src]')
  const url = marker?.dataset.dramaPreviewSrc
  if (!url) return null
  return () => open({ url, label: marker.dataset.dramaPreviewLabel || '资产图片' })
}
