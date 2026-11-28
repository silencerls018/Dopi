import { sourceText } from '../i18n/uiText'
import { CREW_SOUND_POLICY, CREW_SOUND_POLICY_FIELD } from '../shared/crewSoundPolicy'
import { CREW_FRAME_GLOBAL_HEADINGS, CREW_FRAME_PARTS, CREW_FRAME_SHOT_FIELDS, CREW_FRAME_SHOT_GROUPS, CREW_INITIAL_STATE_FIELD } from '../shared/crewPromptPresentation'

export type SwsPromptSection = { heading: string; body: string; start: number; end: number }
export type SwsPromptLayout = {
  template: 'video-prompt-template/v2'
  layoutVersion: 1 | 2
  mode: 'single' | 'multi'
  sections: SwsPromptSection[]
  references: SwsPromptSection
  sound: SwsPromptSection
  timing: SwsPromptSection[]
  environment?: SwsPromptSection
}

export const VIDEO_TEMPLATE_HEADINGS = [
  '剧情概述 / Scene Summary',
  '当前有效参考素材 / ACTIVE REFERENCES',
  '环境氛围与空间层次 / Atmosphere & Spatial Layers',
  '声音 / AUDIO',
  '全场空间基准 / Master Spatial Blocking',
] as const
export const VIDEO_TEMPLATE_V2_HEADINGS = [
  '分镜顺场 / Shot List Overview',
  '场景与角色设定 / Set & Character Setup (Active References)',
  '现场气氛与环境活动 / Atmosphere & Environmental Activity',
  '场面调度 / Master Blocking',
  '声音设计 / Sound Design',
] as const
export const VIDEO_TEMPLATE_V2_PARTS = ['第一部分：全场全局设定', '第二部分：逐镜描述'] as const
// Saved time-line suffixes remain readable. New prompts describe the actual
// camera mode in movement, so assembly does not force handheld onto exceptions.
export const VIDEO_TEMPLATE_HANDHELD = '手持拍摄，晃动强度随剧情变化。'
export const VIDEO_TEMPLATE_LEGACY_HANDHELD = '手持拍摄，画面保持轻微的呼吸感晃动。'
export const VIDEO_TEMPLATE_NO_MUSIC = '不要出现音乐，不要配乐'
export const VIDEO_TEMPLATE_FIRST_FRAME = '画面起幅首帧参考@首帧图片'

const headingText = (line: string) => line.trim().replace(/^#{1,6}\s+/u, '').replace(/\s+#+$/u, '').trim()
  .replace(/\s*\/\s*/gu, ' / ')

function hasFields(body: string, expected: readonly string[]): boolean {
  const fields = body.split('\n').flatMap(line => {
    const match = line.match(/^\s*-\s+([^：:]+)[：:]\s*(.*)$/u)
    return match ? [{ name: headingText(match[1]), value: match[2].trim() }] : []
  })
  let previous = -1
  return expected.every(name => {
    const indexes = fields.flatMap((field, index) => field.name === name ? [index] : [])
    if (indexes.length !== 1 || indexes[0] <= previous || !fields[indexes[0]].value) return false
    previous = indexes[0]
    return true
  })
}

// Old saved prompts remain readable. Newly assembled prompts always use the
// fixed policy; a field with that name must contain the exact program text.
function hasFixedSoundPolicy(body: string): boolean {
  return body.split('\n').some(line => line.trim() === `- ${CREW_SOUND_POLICY_FIELD}：${CREW_SOUND_POLICY}`)
}
function hasV2Sound(body: string): boolean {
  return body.includes(CREW_SOUND_POLICY_FIELD)
    ? hasFixedSoundPolicy(body) && hasFields(body, [CREW_SOUND_POLICY_FIELD, '环境声 / Ambience'])
      && !body.includes('配乐 / Score')
    : hasFields(body, ['配乐 / Score', '环境声 / Ambience'])
}

function parseVideoTemplate(source: string): SwsPromptLayout | null {
  const marks: Array<{ heading: string; start: number; contentStart: number }> = []
  let offset = 0
  for (const line of source.split('\n')) {
    const heading = headingText(line)
    if ((VIDEO_TEMPLATE_HEADINGS as readonly string[]).includes(heading) || /^镜头\d+ /u.test(heading)) {
      marks.push({ heading: line, start: offset, contentStart: offset + line.length + 1 })
    } else if (/^#{1,6}\s+/u.test(line)) return null
    offset += line.length + 1
  }
  if (marks.length < 6 || marks[0].start !== 0
    || marks.slice(0, 5).some((mark, index) => headingText(mark.heading) !== VIDEO_TEMPLATE_HEADINGS[index])) return null
  const shots = marks.slice(5)
  if (shots.some((mark, index) => {
    const number = String(index + 1).padStart(2, '0')
    return headingText(mark.heading) !== `镜头${number} / Shot ${number}`
  })) return null
  const sections = marks.map((mark, index) => {
    const end = marks[index + 1]?.start ?? source.length
    return { heading: mark.heading, body: source.slice(mark.contentStart, end).trim(), start: mark.start, end }
  })
  if (sections.some(section => !section.body)) return null
  if (!hasFields(sections[2].body, ['空气与天气效果', '场景元素与环境活动', '前景安排与空间层次'])
    || !hasFields(sections[4].body, ['人物站位与空间关系 / Positions & Spatial Relationships', '轴线基准 / 180-Degree Rule', '视线基准 / Master Eye-lines'])) return null
  if (!(sections[3].body.includes(VIDEO_TEMPLATE_NO_MUSIC) || sections[3].body.includes(CREW_SOUND_POLICY))
    || !hasFields(sections[3].body, ['固定要求', '跨镜头贯穿声 / Continuous Ambience'])
    || !/^- 镜头专属声音\s*\/\s*Shot-specific Sound\s*[：:]\s*$/mu.test(sections[3].body)) return null
  if (source.split('@首帧图片').length !== 2) return null
  for (const [index, section] of sections.slice(5).entries()) {
    const firstLine = section.body.split('\n')[0]
    const time = firstLine.match(/^-\s+\d+(?:\.\d+)?s\s*[–—-]\s*\d+(?:\.\d+)?s（\d+(?:\.\d+)?秒）(.*)$/u)
    if (!time || !['', VIDEO_TEMPLATE_HANDHELD, VIDEO_TEMPLATE_LEGACY_HANDHELD].includes(time[1].trim())) return null
    if (!hasFields(section.body, ['镜头与景深 / Lens & Depth of Field', '景别与构图', '镜头运动',
      ...(index === 0 ? ['起幅参考'] : []), '落幅构图', '人物动作与表演 / Character Action & Performance', '基础布光', '光影状态与变化'])
      || !/^- 镜头构图与运动\s*\/\s*Framing & Camera Movement\s*[：:]\s*$/mu.test(section.body)
      || !/^- 照明设计\s*\/\s*Lighting Design\s*[：:]\s*$/mu.test(section.body)) return null
    if (!['前景：', '中景：', '后景：'].every(label => section.body.includes(label))
      || /- 人物动作 \/|表演提示与镜头配合 \//u.test(section.body)) return null
    const number = String(index + 1).padStart(2, '0')
    if (!new RegExp(`^\\s+- 镜头${number}\\s*[：:]\\s*\\S`, 'mu').test(sections[3].body)) return null
    if (index === 0 ? !section.body.includes(`起幅参考：${VIDEO_TEMPLATE_FIRST_FRAME}`) : /@首帧图片|^\s*-\s*起幅参考\s*[：:]/mu.test(section.body)) return null
  }
  return { template: 'video-prompt-template/v2', layoutVersion: 1, mode: shots.length === 1 ? 'single' : 'multi', sections,
    references: sections[1], environment: sections[2], sound: sections[3], timing: sections.slice(5) }
}

const v2HeadingText = (line: string) => headingText(line).replace(/^\d+[.、)]\s*/u, '')

/** Read the new presentation independently of the saved layout. This checks
 * fields and references only; "无", a locked focus and unchanged light are valid. */
function parseVideoTemplateV2(source: string, openingFrame = false): SwsPromptLayout | null {
  const headings = openingFrame ? CREW_FRAME_GLOBAL_HEADINGS : VIDEO_TEMPLATE_V2_HEADINGS
  const partHeadings = openingFrame ? CREW_FRAME_PARTS : VIDEO_TEMPLATE_V2_PARTS
  const marks: Array<{ heading: string; start: number; contentStart: number }> = []
  const parts: Array<{ heading: string; start: number; end: number }> = []
  let offset = 0
  for (const line of source.split('\n')) {
    const heading = v2HeadingText(line)
    if ((headings as readonly string[]).includes(heading) || /^镜头\d+ /u.test(heading)) {
      marks.push({ heading: line, start: offset, contentStart: offset + line.length + 1 })
    } else if ((partHeadings as readonly string[]).includes(heading)) {
      parts.push({ heading, start: offset, end: offset + line.length + 1 })
    } else if (/^#{1,6}\s+/u.test(line)) return null
    offset += line.length + 1
  }
  if (marks.length < 6 || marks.slice(0, 5).some((mark, index) => v2HeadingText(mark.heading) !== headings[index])) return null
  const firstPart = parts.find(part => part.heading === partHeadings[0])
  const secondPart = parts.find(part => part.heading === partHeadings[1])
  if (parts.length !== Number(Boolean(firstPart)) + Number(Boolean(secondPart))
    || (firstPart ? firstPart.start !== 0 || source.slice(firstPart.end, marks[0].start).trim() !== '' : marks[0].start !== 0)
    || (secondPart && (secondPart.start < marks[4].contentStart || secondPart.end > marks[5].start
      || source.slice(secondPart.end, marks[5].start).trim() !== ''))) return null
  const shots = marks.slice(5)
  if (shots.some((mark, index) => {
    const number = String(index + 1).padStart(2, '0')
    return !new RegExp(`^镜头${number} / Shot ${number}[：:]\\s*\\S`, 'u').test(v2HeadingText(mark.heading))
  })) return null
  const sections = marks.map((mark, index) => {
    const next = marks[index + 1]?.start ?? source.length
    const end = parts.find(part => part.start >= mark.contentStart && part.start < next)?.start ?? next
    return { heading: mark.heading, body: source.slice(mark.contentStart, end).trim(), start: mark.start, end }
  })
  if (sections.some(section => !section.body)
    || !hasFields(sections[2].body, ['空气与天气效果'])
    || !hasFields(sections[3].body, [openingFrame ? CREW_INITIAL_STATE_FIELD : '人物站位与空间关系 / Positions & Spatial Relationships', '轴线基准 / 180-Degree Rule', '视线基准 / Master Eye-lines'])
    || !hasV2Sound(sections[4].body)
    || source.split('@首帧图片').length > 2) return null
  if (source.includes('@首帧图片') && !sections[5].body.includes('@首帧图片')) return null
  for (const [index, section] of sections.slice(5).entries()) {
    if (!/^-\s+\d+(?:\.\d+)?s\s*[–—-]\s*\d+(?:\.\d+)?s（\d+(?:\.\d+)?秒）$/u.test(section.body.split('\n')[0])) return null
    if (!hasFields(section.body, openingFrame ? CREW_FRAME_SHOT_FIELDS : ['焦段与景深', '焦点调度', '机位与角度', '镜头运动', '起幅参考', '景别与层次', '落幅构图',
      '动作与表演 / Action & Performance', '拟音 / 声画关系', '基础布光', '光影变化'])) return null
    const groups = openingFrame ? CREW_FRAME_SHOT_GROUPS : ['焦段与焦点 / Lens & Focus', '机位与运镜 / Camera Position & Movement',
      '景别与构图 / Shot Size & Composition', '声音细节 / Sound Details', '灯光设计 / Lighting']
    const groupLines = section.body.split('\n').filter(line => /^- .+[：:]\s*$/u.test(line)).map(line => headingText(line.slice(2).replace(/[：:]\s*$/u, '')))
    if (JSON.stringify(groupLines) !== JSON.stringify(groups)
      || (!openingFrame && !['前景：', '中景：', '后景：'].every(label => section.body.includes(label)))
      || (openingFrame && !/^  - 空间层次 \/ Spatial Layers[：:]\s*$/mu.test(section.body))) return null
    const opening = section.body.split('\n').find(line => /^\s*-\s*(?:起幅参考|起始状态)[：:]/u.test(line)) ?? ''
    const frameBindings = section.body.split('\n').filter(line => /^\s*-\s*首帧(?:素材|绑定)[：:]/u.test(line))
    if (frameBindings.length > 1 || (frameBindings.length && (!hasFields(section.body, [frameBindings[0].includes('首帧素材') ? '首帧素材' : '首帧绑定']) || index > 0))) return null
    if (index > 0 && section.body.includes('@首帧图片')) return null
    if (index === 0 && section.body.includes('@首帧图片')
      && !opening.includes(VIDEO_TEMPLATE_FIRST_FRAME) && !frameBindings.some(line => line.includes(VIDEO_TEMPLATE_FIRST_FRAME))) return null
  }
  return { template: 'video-prompt-template/v2', layoutVersion: 2, mode: shots.length === 1 ? 'single' : 'multi', sections,
    references: sections[1], environment: sections[2], sound: sections[4], timing: sections.slice(5) }
}

/** Both saved and current layouts remain readable without rewriting their prose. */
export function parseSwsPromptLayout(value: string): SwsPromptLayout | null {
  const source = value.replace(/\r\n/g, '\n')
  if (!source || source !== source.trim()) return null
  return parseVideoTemplateV2(source, true) ?? parseVideoTemplateV2(source) ?? parseVideoTemplate(source)
}
export function swsSoundValid(layout: SwsPromptLayout | null): boolean {
  return Boolean(layout && (layout.layoutVersion === 2
    ? hasV2Sound(layout.sound.body)
    : layout.sound.body.includes(VIDEO_TEMPLATE_NO_MUSIC) || layout.sound.body.includes(CREW_SOUND_POLICY)))
}
export type SwsPromptLayoutDiagnosis = { code: 'video_unit_prompt_empty' | 'video_unit_prompt_whitespace' | 'video_unit_prompt_layout'; message: string }
export function diagnoseSwsPromptLayout(value: string): SwsPromptLayoutDiagnosis | null {
  if (parseSwsPromptLayout(value)) return null
  if (!value.trim()) return { code: 'video_unit_prompt_empty', message: sourceText('completeThePromptUsingTheCurrentTemplate') }
  if (value !== value.trim()) return { code: 'video_unit_prompt_whitespace', message: sourceText('promptsMustNotStartOrEndWithWhitespace') }
  return { code: 'video_unit_prompt_layout', message: sourceText('keepTheFullTemplateOutlineFiveGlobalSections') }
}
