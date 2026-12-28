/** Only whole heading lines count. A mention of a heading in dialogue is not an asset declaration. */
export const shotDiagramSectionTitle = '【人物站位参考图｜严禁入镜】'

const images = String.raw`(?:(?:图片|图像|画面|视觉)(?:素材|资产)?(?:参考图?|引用)|参考图(?:片|像)?(?:引用|素材)?|引用图(?:片|像)?|(?:image|photo|picture|visual)[ \t]+(?:references?|refs?)|(?:reference|input)[ \t]+(?:images?|photos?|pictures?))`
const assets = String.raw`(?:(?:资产|素材)(?:引用|参考)|(?:引用|参考)(?:资产|素材)|(?:asset|material|media)[ \t]+(?:references?|refs?)|reference[ \t]+(?:assets?|materials?|media))`
const crew = String.raw`当前有效参考素材 / ACTIVE REFERENCES|场景与角色设定 / Set & Character Setup \(Active References\)|素材与声音规则`
const title = '(?:' + images + '|' + assets + ')(?:列表|清单|区)?'
const name = title + '(?:[ \\t]*(?:/|｜|\\|)[ \\t]*' + title + ')?'
const number = String.raw`(?:(?:\d{1,2}|[一二三四五六七八九十]{1,3})[、.．)）][ \t]*)?`
const label = (value: string) => '(?:\\[[ \\t]*' + value + '[ \\t]*\\]|【[ \\t]*' + value + '[ \\t]*】|' + value + ')'
const prefix = String.raw`^[ \t]*(?:#{1,6}[ \t]+)?` + number + String.raw`(?:(?:\*\*|__)[ \t]*)?`
const suffix = String.raw`[ \t]*(?:[：:][ \t]*)?(?:(?:\*\*|__)[ \t]*(?:[：:][ \t]*)?)?(?:#{1,6}[ \t]*)?\r?$`
export const videoAssetSectionHeader = new RegExp(prefix + '(?:' + label(name) + '|' + shotDiagramSectionTitle + ')' + suffix, 'imu')
const specialHeader = new RegExp(prefix + label('(?:参考图锚定|' + crew + ')') + suffix, 'imu')
const imageTitle = new RegExp(images, 'iu')

// Plain section names complement explicit bracketed, numbered and Markdown headings.
const nextLabel = String.raw`(?:固定文字|剧本(?:原文|正文)?|场景与动作连续性|对白|台词|剧情|声音设计|动作(?:描述)?|镜头(?:运动|语言|描述|列表)|运镜|分镜(?:脚本|描述)?|画面(?:描述|风格)|视频提示词|负面提示词|提示词正文|正文|script|dialogue|action|camera(?:[ \t]+movement)?|(?:video[ \t]+|negative[ \t]+)?prompt|storyboard)`
export const videoAssetSectionEnd = new RegExp(
  String.raw`^[ \t]*(?:#{1,6}\s|~~~|\x60{3}|-{3,}[ \t]*\r?$|(?:\[|【)[^@\r\n]{1,80}(?:\]|】)[ \t]*[：:]?[ \t]*\r?$|(?:\*\*|__)[^@\r\n]{1,80}(?:\*\*|__)[ \t]*[：:]?[ \t]*\r?$|`
    + String.raw`环境氛围与空间层次 / |现场气氛与环境活动 / |- 声音规则：|逐镜拍摄[ \t]*\r?$`
    + '|' + number + nextLabel + String.raw`[ \t]*(?:[：:]|\r?$))` + '|' + videoAssetSectionHeader.source + '|' + specialHeader.source,
  'imu',
)

type Range = { start: number; end: number }
type Section = Range & {
  kind: 'asset' | 'image' | 'anchor' | 'crew' | 'diagram'
  heading: number
  diagram?: number
  diagramBody?: number
}

/** All independent media lists in source order. A diagram inside one list is a subsection. */
export function videoReferenceSections(prompt: string): Section[] {
  if (!videoAssetSectionHeader.test(prompt) && !specialHeader.test(prompt)) return []
  const sections: Section[] = []
  let active: Section | undefined
  for (const row of prompt.matchAll(/^[^\r\n]+\r?/gmu)) {
    const line = row[0]
    const special = specialHeader.test(line)
    const header = special || videoAssetSectionHeader.test(line)
    if (!header && (!active || !videoAssetSectionEnd.test(line))) continue
    const diagram = header && line.includes(shotDiagramSectionTitle)
    if (diagram && active && active.diagram === undefined) {
      active.diagram = row.index
      active.diagramBody = row.index + line.length
      continue
    }
    if (active) active.end = row.index
    active = undefined
    if (!header) continue
    const kind = special ? (line.includes('参考图锚定') ? 'anchor' : 'crew') :
      diagram ? 'diagram' : imageTitle.test(line) ? 'image' : 'asset'
    active = { kind, heading: row.index, start: row.index + line.length, end: prompt.length }
    if (diagram) {
      active.diagram = row.index
      active.diagramBody = active.start
    }
    sections.push(active)
  }
  return sections
}

function insertionSection(sections: Section[]) {
  for (const kind of ['image', 'asset', 'anchor', 'crew']) {
    const candidates = sections.filter(section => section.kind === kind)
    if (candidates.length) return candidates.length === 1 ? candidates[0] : undefined
  }
}

function offsets(section?: Section): Range | undefined {
  if (section) return { start: section.start, end: section.end }
}

/** Only a uniquely identified, ordinary picture list can host a new diagram subsection. */
export function videoImageReferenceRange(prompt: string): Range | undefined {
  return offsets(insertionSection(videoReferenceSections(prompt)))
}

/** Also recognise a standalone diagram list without treating intervening dialogue as material. */
export function videoAssetReferenceRange(prompt: string): Range | undefined {
  const sections = videoReferenceSections(prompt)
  const marked = sections.find(section => section.diagram !== undefined)
  const selected = insertionSection(sections)
  if (marked?.diagramBody !== undefined && (marked !== selected || marked.kind === 'anchor' || marked.kind === 'crew'))
    return { start: marked.diagramBody, end: marked.end }
  if (selected?.kind === 'asset' || selected?.kind === 'image') return offsets(selected)
  return offsets(sections.find(section => section.kind === 'asset' || section.kind === 'image'))
}
