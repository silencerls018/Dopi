import { shotDiagramSectionTitle, videoImageReferenceRange, videoReferenceSections } from './videoReferenceSections'
import { videoReferenceListRanges } from './drama/sceneAnchorReference'

export type ShotDiagramRole = 'start' | 'end' | 'both' | 'moment'

const phases: Record<ShotDiagramRole,string> = { start:'开场', end:'结尾', both:'开场与结尾', moment:'镜中' }
const title = '这是人物站位参考图'
const spatialOnly = '仅参考人物的相对位置、朝向和走位。'
export const shotDiagramBan = '严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。'
export const conditionalDiagramInstruction = '如引用站位图，' + spatialOnly + shotDiagramBan
export const shotDiagramWritingGuidance = '仅引用站位图时，在图片引用栏末尾空一行，独占一行写' + shotDiagramSectionTitle +
  '，换行后每张站位图以实际 @ 图片引用开头，空一格写「' + shotDiagramInstruction() + '」无法确定图片引用栏时将整节放在全文末尾。'
export const shotDiagramMarkerInstruction = '图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。'
export const shotDiagramMarkerNote = shotDiagramMarkerInstruction + '角色沿用原造型。'
export const previousDiagramNote = '这张图片只用于说明人物站位。' + shotDiagramMarkerNote

function heading(role?: ShotDiagramRole) {
  return title + (role ? '（' + phases[role] + '）' : '')
}

export function shotDiagramInstruction(role?: ShotDiagramRole) {
  return heading(role) + '。' + spatialOnly + shotDiagramBan
}

export function shotDiagramRoleAfterMention(suffix: string) {
  const text = suffix.trimStart()
  return (Object.keys(phases) as ShotDiagramRole[]).find(role => text.startsWith(heading(role)))
}

const diagramLine = /^@(?:\[asset:[^\]\r\n]+\]|(?:图片|图|image)\d+)[ \t]+这是人物站位参考图/u
const missingLine = /^(?:起始|结束|起止)站位（待补参考图）：/u
function withoutLeadingBreaks(text: string, offset: number) {
  return text.slice(0,offset).replace(/(?:\r?\n){1,2}$/u,'')
}

/** Keep the diagram subsection last. Only the app's own lines move, never an actor or a line of dialogue. */
export function layoutShotDiagramSection(prompt: string, added: readonly string[] = []) {
  if (!added.length && !prompt.includes(shotDiagramSectionTitle) && !prompt.includes(title) &&
      !prompt.includes(conditionalDiagramInstruction) && !prompt.includes('站位（待补参考图）')) return prompt
  const nl = prompt.includes('\r\n') ? '\r\n' : '\n'
  const parent = videoImageReferenceRange(prompt)
  const existing = prompt.includes(shotDiagramSectionTitle) ? videoReferenceSections(prompt).find(row=>row.diagram !== undefined) : undefined
  const standalone = existing?.diagram !== undefined && (!parent || existing.diagram < parent.start || existing.diagram >= parent.end)
  const end = standalone ? existing.end : parent?.end ?? prompt.length
  const from = standalone ? existing.diagramBody! : parent?.start ?? end
  const start = from - (prompt[from-1] === '\r' ? 1 : 0)
  const before = standalone ? withoutLeadingBreaks(prompt,existing.diagram!) : prompt.slice(0,start)
  const section = prompt.slice(start,end)
  const pictures: string[] = [], notes: string[] = []
  let hadTitle = !!standalone
  const ordinary = section.replace(/\r?\n([^\r\n]*)/gu, (full, raw: string, offset: number) => {
    const line = raw.trim()
    if (!line && section.slice(offset + full.length).startsWith(nl + shotDiagramSectionTitle)) return ''
    if (line === shotDiagramSectionTitle) { hadTitle = true; return '' }
    if (diagramLine.test(line)) pictures.push(raw)
    else if (line === shotDiagramMarkerNote || line === previousDiagramNote || missingLine.test(line) ||
      (line.includes(conditionalDiagramInstruction) && /^(?:本镜站位（逐镜线稿）：|站位图例：|如引用站位图，)/u.test(line))) notes.push(raw)
    else return full
    return ''
  })
  for (const line of added) (diagramLine.test(line) ? pictures : notes).push(line)
  if (!pictures.length && !notes.length && !hadTitle) return prompt
  const lines = [...new Set(pictures), ...new Set(notes.filter(note => pictures.length || note !== shotDiagramMarkerNote))]
  // An edited or manually pinned diagram still belongs under its original heading.
  if (hadTitle && !pictures.length && !added.length && /@(?:\[asset:|(?:图片|图|image)\d)/u.test(
    standalone ? ordinary : section.slice(section.indexOf(shotDiagramSectionTitle) + shotDiagramSectionTitle.length))) return prompt
  const tail = prompt.slice(end)
  if (!lines.length) return before + ordinary + tail
  // A formerly free-form prompt can gain a picture list when the user switches templates.
  if (standalone && (parent || tail)) return layoutShotDiagramSection(before + ordinary + tail,lines)
  const body = before + ordinary
  const at = body.replace(/(?:\r?\n[ \t]*)+$/u,'').length
  const after = body.slice(at)
  const gap = tail ? after || nl + nl : ''
  return body.slice(0,at) + (at ? nl + nl : '') + shotDiagramSectionTitle + nl + lines.join(nl) + gap + tail
}

/** The provider's final slot order also covers scene drawings, manual pins and edge-only files. */
export function annotateSubmittedDiagrams(prompt: string, mentions: readonly string[]) {
  if (!mentions.length) return prompt
  const pending = new Set(mentions)
  // Keep provider slots fixed while moving bare pins to the final subsection.
  for (const range of videoReferenceListRanges(prompt).reverse()) {
    const start = range.start - (prompt[range.start-1] === '\r' ? 1 : 0)
    const section = prompt.slice(start, range.end)
    const body = section.replace(/\r?\n[^\r\n]*/gu, line => {
      const value = line.trim()
      if (value.includes(shotDiagramBan)) pending.delete(value.split(/\s/u,1)[0])
      return mentions.includes(value) ? '' : line
    })
    if (body !== section) prompt = prompt.slice(0,start) + body + prompt.slice(range.end)
  }
  const instruction = ' ' + shotDiagramInstruction()
  return layoutShotDiagramSection(prompt, [...pending].map(mention => mention + instruction))
}

/** Handwritten captions and pre-upgrade prompts may have only the warning about markings. */
export function withShotDiagramSpatialInstruction(prompt: string): string {
  const spatial = prompt.includes(shotDiagramBan) ? '' : shotDiagramInstruction()
  const markers = prompt.includes(shotDiagramMarkerInstruction) ? '' : shotDiagramMarkerNote
  if (!spatial && !markers) return prompt
  return layoutShotDiagramSection(prompt, [spatial + markers])
}
