import { decodePromptMentionUrl, parseDramaCardReference } from './drama/cardReference'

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

/** Literal captions in older reference lists can repeat the card name before a separator or voice clause. */
export function repeatedAssetCaption(tail: string, name: string): string {
  if (!name) return ''
  let end = 0
  for (;;) {
    let start = end
    while (tail[start] === ' ' || tail[start] === '\t') start++
    if ((end > 0 && start === end) || !tail.startsWith(name, start)) break
    end = start + name.length
  }
  return end && /^[ \t]*(?:$|[\r\n，,。；;：:！？!?、]|\.(?![\p{L}\p{N}_])|参考音|音色参考)/u.test(tail.slice(end))
    ? tail.slice(0, end) : ''
}

/** Reference section header used by DOPI v3 and the quick-video prompt template. */
export const videoAssetSectionHeader = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\[素材引用\]|【素材引用】|素材引用[：:])[ \t]*\r?$/m

/** The angle-delimited description makes even a multiword name unambiguous. */
export const describedAssetReferenceLine = /^[ \t]*(?:[-*+][ \t]+)?@([^@<>\r\n]+?)[ \t]+<.*>[ \t]*[，,。；;.]?[ \t]*$/u

const videoAssetSectionEnd = /^[ \t]*(?:#{1,6}\s|(?:固定文字|剧本原文)[：:]|(?:\[|【)[^@\r\n]{1,80}(?:\]|】)[ \t]*\r?$|~~~|\x60{3})/m

/** Absolute offsets of the reference block within the original prompt. */
export function videoAssetReferenceRange(prompt: string): { start: number; end: number } | undefined {
  const header = videoAssetSectionHeader.exec(prompt)
  if (!header) return undefined
  const start = header.index + header[0].length
  const next = videoAssetSectionEnd.exec(prompt.slice(start))
  return { start, end: next ? start + next.index : prompt.length }
}

/** Write the assistant's plain-text declaration into the section consumed by canvas references. */
export function upsertPromptAssetReference(prompt: string, assetName: string, description: string, knownReferenceUrls: readonly string[] = []): string {
  const name = assetName.trim().replace(/^@/u, '').trim()
  const detail = description.trim().replace(/^<([\s\S]*)>$/u, '$1').trim().replace(/[ \t]*[\r\n]+[ \t]*/gu, ' ')
  if (!name || /[\r\n@<>]/u.test(name) || name.startsWith('[asset:') || !detail) {
    throw new Error('请提供资产名称和说明，以便写入提示词。')
  }
  const tag = '@' + name
  const entry = tag + ' <' + detail + '>'
  const newline = prompt.includes('\r\n') ? '\r\n' : '\n'
  const range = videoAssetReferenceRange(prompt)
  const body = range ? prompt.slice(range.start, range.end) : prompt
  function appendSection(text: string, row: string) {
    const separator = !text || /\r?\n\r?\n$/u.test(text) ? '' : text.endsWith('\n') ? newline : newline + newline
    return text + separator + '【素材引用】' + newline + row
  }
  // The editor can already have turned a name into a pinned card or file. Keep that exact selection.
  for (const chip of body.matchAll(/@\[asset:([^\]\r\n]+)\]/gu)) {
    const url = decodePromptMentionUrl(chip[1])
    if (!knownReferenceUrls.includes(url) && parseDramaCardReference(url)?.name !== name) continue
    const at = (range?.start ?? 0) + chip.index + chip[0].length
    const tail = prompt.slice(at).split(/[\r\n]/u, 1)[0]
    const old = /^[ \t]+<.*>(?=[ \t]*[，,。；;.]?[ \t]*$)/u.exec(tail)?.[0] ||
      /^[ \t]+<[^>]*>/u.exec(tail)?.[0] || repeatedAssetCaption(tail, name)
    return prompt.slice(0, at) + ' <' + detail + '>' + prompt.slice(at + old.length)
  }
  for (const line of body.matchAll(/^[ \t]*(?:[-*+][ \t]+)?(@[^\r\n]*)/gmu)) {
    const reference = line[1].trimEnd()
    if (!reference.startsWith(tag)) continue
    const tail = reference.slice(tag.length)
    const caption = repeatedAssetCaption(tail, name)
    const oldDetail = /^[ \t]+<.*>(?=[ \t]*[，,。；;.]?$)/u.exec(tail)?.[0]
    const legacyPurpose = /^[ \t]+(?:作为|用于|用作|as\b|for\b)[^@<>]*$/iu.test(tail)
    const plainRow = range && (legacyPurpose || /^[，,。；;.]$/u.test(tail) ||
      (caption && /^[ \t]*[，,。；;.]?$/u.test(tail.slice(caption.length))))
    if (tail && !oldDetail && !plainRow) continue
    const prefix = line[0].slice(0, line[0].length - line[1].length)
    const row = prefix + entry + (oldDetail ? tail.slice(oldDetail.length) : '') + line[1].slice(reference.length)
    if (range) {
      const start = range.start + line.index
      return prompt.slice(0, start) + row + prompt.slice(start + line[0].length)
    }
    // Move just the declaration. The rest of a free-form prompt must stay outside the reference section.
    const nextLine = prompt.indexOf('\n', line.index + line[0].length)
    const remainder = prompt.slice(0, line.index) + (nextLine < 0 ? '' : prompt.slice(nextLine + 1))
    return appendSection(remainder, row)
  }
  if (!range) return appendSection(prompt, entry)
  // Append before the section's trailing blank lines and the next authored heading.
  const trailing = /(?:\r?\n[ \t]*)*$/u.exec(body)!
  if (body.trim()) {
    const at = range.start + trailing.index
    return prompt.slice(0, at) + newline + entry + prompt.slice(at)
  }
  const at = range.start + (body.startsWith('\n') ? 1 : 0)
  return prompt.slice(0, at) + (at === range.start ? newline : '') + entry
    + (at < prompt.length ? newline : '') + prompt.slice(at)
}
