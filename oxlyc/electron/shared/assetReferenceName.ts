/** One reference-name grammar for authored assets, prompt parsing and canvas delivery. */
export const ASSET_REFERENCE_TAG_SOURCE = String.raw`@[\p{L}\p{N}（）()](?:[\p{L}\p{N}_\\/·・｜（）()-]|\.(?=[\p{L}\p{N}_\\/·・｜（）()-]))*`
export const ASSET_REFERENCE_TAG_PATTERN = new RegExp(`^${ASSET_REFERENCE_TAG_SOURCE}$`, 'u')

export function isAssetReferenceTag(value: unknown): value is string {
  return typeof value === 'string' && ASSET_REFERENCE_TAG_PATTERN.test(value)
}

/** Return a new regexp so callers never share a mutable lastIndex. */
export function assetReferenceTagRegex(flags = 'gu'): RegExp {
  return new RegExp(ASSET_REFERENCE_TAG_SOURCE, flags)
}

/** In a video reference list, either the preceding label or the asset name can specify audio. */
export function isVideoVoiceReference(prefix: string, tag: string): boolean {
  return /(?:参考音|音色参考)[ \t]*[：:]?[ \t]*$/u.test(prefix) || /(?:音色|参考音|配音)$/u.test(tag)
}

/** Reference section header used by DOPI v3 and the quick-video prompt template. */
export const videoAssetSectionHeader = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\[素材引用\]|【素材引用】|素材引用[：:])[ \t]*\r?$/m

const videoAssetSectionEnd = /^[ \t]*(?:#{1,6}\s|(?:固定文字|剧本原文)[：:]|(?:\[|【)[^@\r\n]{1,80}(?:\]|】)[ \t]*\r?$|~~~|\x60{3})/m

/** Absolute offsets of the reference block within the original prompt. */
export function videoAssetReferenceRange(prompt: string): { start: number; end: number } | undefined {
  const header = videoAssetSectionHeader.exec(prompt)
  if (!header) return undefined
  const start = header.index + header[0].length
  const next = videoAssetSectionEnd.exec(prompt.slice(start))
  return { start, end: next ? start + next.index : prompt.length }
}
