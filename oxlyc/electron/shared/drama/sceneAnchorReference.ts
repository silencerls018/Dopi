import { decodePromptMentionUrl } from './cardReference'
import { videoAssetReferenceRange } from '../assetReferenceName'

const header = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\[参考图锚定\]|【参考图锚定】|参考图锚定[：:])[ \t]*\r?$/mu
const endOfSection =
  /^[ \t]*(?:#{1,6}\s|(?:固定文字|剧本原文|素材引用)[：:]|(?:\[|【)[^@\r\n]{1,80}(?:\]|】)[ \t]*\r?$|~~~|`{3})/mu

export function sceneAnchorReferenceRange(prompt: string) {
  const match = header.exec(prompt)
  if (!match) return
  const start = match.index + match[0].length
  const next = endOfSection.exec(prompt.slice(start))
  return { start, end: next ? start + next.index : prompt.length }
}

export function materialReferenceListRange(prompt: string) {
  const material = videoAssetReferenceRange(prompt)
  if (!material) return
  const anchor = header.exec(prompt)
  if (anchor && material.start < anchor.index && anchor.index < material.end)
    return { start: material.start, end: anchor.index }
  return material
}

export function videoReferenceListRanges(prompt: string) {
  return [materialReferenceListRange(prompt), sceneAnchorReferenceRange(prompt)]
    .filter((range) => range !== undefined)
    .sort((left, right) => left.start - right.start)
}

/** The location declaration has a scene name and the explicit role “场景总图”. Other anchor rows stay separate. */
export function sceneAnchorLocations(prompt: string) {
  const range = sceneAnchorReferenceRange(prompt)
  const locations = new Map<number, { name: string; url?: string; end: number }>()
  if (!range) return locations
  const location =
    /^([ \t]*(?:[-*+][ \t]+)?)(@(?:\[asset:([^\]\r\n]+)\][ \t\u3000]*)?([^@[\]<>，。；;：:\r\n]{1,150}?))(?=[ \t\u3000]+场景总图(?:[，,。.;；：:！!（(\s]|$))/gmu
  for (const match of prompt.slice(range.start, range.end).matchAll(location)) {
    const offset = range.start + match.index + match[1].length
    const name = match[4].trim()
    if (name)
      locations.set(offset, {
        name,
        end: offset + match[2].length,
        ...(match[3] && { url: decodePromptMentionUrl(match[3]) }),
      })
  }
  return locations
}
