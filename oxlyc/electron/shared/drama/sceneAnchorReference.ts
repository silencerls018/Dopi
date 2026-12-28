import { decodePromptMentionUrl } from './cardReference'
import { videoReferenceSections } from '../videoReferenceSections'

export function sceneAnchorReferenceRange(prompt: string) {
  const anchor = videoReferenceSections(prompt).find(section => section.kind === 'anchor')
  if (anchor) return { start: anchor.start, end: anchor.diagram ?? anchor.end }
}

export function materialReferenceListRange(prompt: string) {
  const material = videoReferenceSections(prompt).find(section => section.kind === 'asset' || section.kind === 'image')
  if (material) return { start: material.start, end: material.diagram ?? material.end }
}

export function videoReferenceListRanges(prompt: string) {
  return videoReferenceSections(prompt).flatMap(({ start, end, kind, diagramBody }) => {
    // Crew shots bind files to explicit model slots. Auto-submitting the whole block bypasses that validation.
    if (kind === 'crew') return diagramBody === undefined ? [] : [{ start: diagramBody, end }]
    return [{ start, end }]
  })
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
