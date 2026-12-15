/** Editors encode the whole URL inside a mention. Some older drafts wrote the URL directly. */
export function decodePromptMentionUrl(payload: string): string {
  if (/^[a-z][a-z\d+.-]*:/i.test(payload)) return payload
  try { return decodeURIComponent(payload) } catch { return payload }
}

/** A card can be referenced before an image exists. Preserve its stable ID across renames. */
export function buildDramaCardReference(projectId: string, assetId: string, displayName?: string): string {
  const base = 'oxlyc-card://asset/' + encodeURIComponent(projectId) + '/' + encodeURIComponent(assetId)
  return displayName?.trim() ? base + '?name=' + encodeURIComponent(displayName.trim()) : base
}

export function parseDramaCardReference(value: string): { projectId: string; assetId: string; name: string } | undefined {
  const url = decodePromptMentionUrl(value)
  const card = /^oxlyc-card:\/\/asset\/([^/?#\\]+)\/([^/?#\\]+)(?:\?name=([^&#]*))?$/u.exec(url)
  if (card) {
    try {
      const projectId = decodeURIComponent(card[1])
      const assetId = decodeURIComponent(card[2])
      if (!projectId.trim() || /[/\\]/u.test(projectId) || !assetId.trim()) return undefined
      const label = assetId.replace(/^drama-(?:character|scene|prop)-/u, '')
      let name = assetId
      try { name = decodeURIComponent(label) || assetId } catch { /* Other card IDs are opaque. */ }
      if (card[3]) name = decodeURIComponent(card[3]).trim() || name
      return { projectId, assetId, name }
    } catch { return undefined }
  }
  // Older drafts sometimes placed a card ID where a project file path belongs.
  const match = /^oxlyc-local:\/\/asset\/([^/?#\\]+)\/drama-(character|scene|prop)-([^/?#\\]+)$/u.exec(url)
  if (!match) return undefined
  try {
    const projectId = decodeURIComponent(match[1])
    const name = decodeURIComponent(match[3])
    if (!projectId.trim() || /[/\\]/u.test(projectId) || !name.trim()) return undefined
    // A real file can have the same prefix as a card. Leave its media URL untouched.
    if (/\.(?:avif|bin|bmp|gif|heic|heif|ico|jpe?g|jfif|png|svg|tiff?|webp|aac|flac|m4a|mp3|ogg|wav|avi|m4v|mkv|mov|mp4|webm)$/iu.test(name)) return undefined
    return { projectId, assetId: 'drama-' + match[2] + '-' + encodeURIComponent(name), name }
  } catch { return undefined }
}
