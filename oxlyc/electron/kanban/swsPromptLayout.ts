import { sourceText } from '../i18n/uiText'
import { CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY, CREW_SOUND_POLICY_FIELD } from '../shared/crewSoundPolicy'
import { CREW_COMPACT_PARTS, CREW_COMPACT_SHOT_GROUPS, CREW_FRAME_GLOBAL_HEADINGS, CREW_FRAME_PARTS, CREW_FRAME_SHOT_FIELDS, CREW_FRAME_SHOT_GROUPS, CREW_INITIAL_STATE_FIELD, CREW_WORLD_END, CREW_WORLD_FIELDS, CREW_WORLD_GLOBAL_HEADINGS, CREW_WORLD_PARTS, CREW_WORLD_SHOT_FIELDS } from '../shared/crewPromptPresentation'

export type SwsPromptSection = { heading: string; body: string; start: number; end: number }
export type SwsPromptLayout = {
  template: 'video-prompt-template/v2'
  layoutVersion: 1 | 2 | 3 | 4 | 5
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
const knownParts = new Set<string>([...CREW_WORLD_PARTS, ...CREW_FRAME_PARTS, ...VIDEO_TEMPLATE_V2_PARTS])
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
    } else if (knownParts.has(heading) || /^#{1,6}\s+/u.test(line)) return null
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
function parseVideoTemplateV2(source: string, openingFrame = false, world = false): SwsPromptLayout | null {
  const headings = world ? CREW_WORLD_GLOBAL_HEADINGS : openingFrame ? CREW_FRAME_GLOBAL_HEADINGS : VIDEO_TEMPLATE_V2_HEADINGS
  const partHeadings = world ? CREW_WORLD_PARTS : openingFrame ? CREW_FRAME_PARTS : VIDEO_TEMPLATE_V2_PARTS
  const marks: Array<{ heading: string; start: number; contentStart: number }> = []
  const parts: Array<{ heading: string; start: number; end: number }> = []
  let offset = 0
  for (const line of source.split('\n')) {
    const heading = v2HeadingText(line)
    if ((headings as readonly string[]).includes(heading) || /^镜头\d+ /u.test(heading)) {
      marks.push({ heading: line, start: offset, contentStart: offset + line.length + 1 })
    } else if (knownParts.has(heading)) {
      // Early three-part world prompts share their first heading with the older two-part layout.
      // The body, exact part count and final snapshot still select the layout version.
      const part = world && heading === CREW_FRAME_PARTS[0] ? CREW_WORLD_PARTS[0] : heading
      if (!(partHeadings as readonly string[]).includes(part)) return null
      parts.push({ heading: part, start: offset, end: offset + line.length + 1 })
    } else if (/^#{1,6}\s+/u.test(line)) return null
    offset += line.length + 1
  }
  const shotStart = headings.length
  if (marks.length <= shotStart || marks.slice(0, shotStart).some((mark, index) => v2HeadingText(mark.heading) !== headings[index])) return null
  const firstPart = parts.find(part => part.heading === partHeadings[0])
  const secondPart = parts.find(part => part.heading === partHeadings[1])
  const endPart = world ? parts.find(part => part.heading === CREW_WORLD_END) : undefined
  if (world && (!firstPart || !secondPart || !endPart || endPart.start <= marks[marks.length - 1].contentStart
    || !hasFields(source.slice(endPart.end), CREW_WORLD_FIELDS))) return null
  if (parts.length !== Number(Boolean(firstPart)) + Number(Boolean(secondPart)) + Number(Boolean(endPart))
    || (firstPart ? firstPart.start !== 0 || source.slice(firstPart.end, marks[0].start).trim() !== '' : marks[0].start !== 0)
    || (secondPart && (secondPart.start < marks[shotStart - 1].contentStart || secondPart.end > marks[shotStart].start
      || source.slice(secondPart.end, marks[shotStart].start).trim() !== ''))) return null
  const shots = marks.slice(shotStart)
  if (shots.some((mark, index) => {
    const number = String(index + 1).padStart(2, '0')
    return !new RegExp(`^镜头${number} / Shot ${number}[：:]\\s*\\S`, 'u').test(v2HeadingText(mark.heading))
  })) return null
  const sections = marks.map((mark, index) => {
    const next = marks[index + 1]?.start ?? source.length
    const end = parts.find(part => part.start >= mark.contentStart && part.start < next)?.start ?? next
    return { heading: mark.heading, body: source.slice(mark.contentStart, end).trim(), start: mark.start, end }
  })
  const sound = sections[shotStart - 1]
  if (sections.some(section => !section.body) || source.split('@首帧图片').length > 2) return null
  if (world) {
    if (!hasFields(sections[2].body, CREW_WORLD_FIELDS) || !hasFixedSoundPolicy(sound.body)) return null
  } else if (!hasFields(sections[2].body, ['空气与天气效果'])
    || !hasFields(sections[3].body, [openingFrame ? CREW_INITIAL_STATE_FIELD : '人物站位与空间关系 / Positions & Spatial Relationships', '轴线基准 / 180-Degree Rule', '视线基准 / Master Eye-lines'])
    || !hasV2Sound(sound.body)) return null
  const timing = sections.slice(shotStart)
  if (source.includes('@首帧图片') && !timing[0].body.includes('@首帧图片')) return null
  for (const [index, section] of timing.entries()) {
    if (!/^-\s+\d+(?:\.\d+)?s\s*[–—-]\s*\d+(?:\.\d+)?s（\d+(?:\.\d+)?秒）$/u.test(section.body.split('\n')[0])) return null
    if (!hasFields(section.body, world ? CREW_WORLD_SHOT_FIELDS : openingFrame ? CREW_FRAME_SHOT_FIELDS : ['焦段与景深', '焦点调度', '机位与角度', '镜头运动', '起幅参考', '景别与层次', '落幅构图',
      '动作与表演 / Action & Performance', '拟音 / 声画关系', '基础布光', '光影变化'])) return null
    const groups = openingFrame ? CREW_FRAME_SHOT_GROUPS : ['焦段与焦点 / Lens & Focus', '机位与运镜 / Camera Position & Movement',
      '景别与构图 / Shot Size & Composition', '声音细节 / Sound Details', '灯光设计 / Lighting']
    const groupLines = section.body.split('\n').filter(line => /^- .+[：:]\s*$/u.test(line)).map(line => headingText(line.slice(2).replace(/[：:]\s*$/u, '')))
    if (JSON.stringify(groupLines) !== JSON.stringify(groups)
      || (!openingFrame && !['前景：', '中景：', '后景：'].every(label => section.body.includes(label)))
      || (openingFrame && !/^ {2}- 空间层次 \/ Spatial Layers[：:]\s*$/mu.test(section.body))) return null
    const opening = section.body.split('\n').find(line => /^\s*-\s*(?:起幅参考|起始状态)[：:]/u.test(line)) ?? ''
    const frameBindings = section.body.split('\n').filter(line => /^\s*-\s*首帧(?:素材|绑定)[：:]/u.test(line))
    if (frameBindings.length > 1 || (frameBindings.length && (!hasFields(section.body, [frameBindings[0].includes('首帧素材') ? '首帧素材' : '首帧绑定']) || index > 0))) return null
    if (index > 0 && section.body.includes('@首帧图片')) return null
    if (index === 0 && section.body.includes('@首帧图片')
      && !opening.includes(VIDEO_TEMPLATE_FIRST_FRAME) && !frameBindings.some(line => line.includes(VIDEO_TEMPLATE_FIRST_FRAME))) return null
  }
  if (endPart) sections.push({ heading: endPart.heading, start: endPart.start, end: source.length, body: source.slice(endPart.end).trim() })
  return { template: 'video-prompt-template/v2', layoutVersion: world ? 3 : 2, mode: shots.length === 1 ? 'single' : 'multi', sections,
    references: sections[1], environment: sections[2], sound, timing }
}

const compactShotHeading = /^镜头(\d+)｜(\d+)–(\d+)秒$/u
const compactSoundHeading = '- 声音规则：'
const compactClosingField = '- 本段变化：'
const compactSoundPolicies = { 4: CREW_SOUND_POLICY, 5: CREW_EDITABLE_SOUND_POLICY } as const

function compactClosingVersion(body: string): 4 | 5 | null {
  const [field, ...rows] = body.split('\n')
  if (!field.startsWith(compactClosingField)) {
    return !rows.some(row => row.trimStart().startsWith(compactClosingField)) && hasFields(body, CREW_WORLD_FIELDS) ? 4 : null
  }
  if (field === compactClosingField + '无') return rows.length === 0 ? 5 : null
  const changes = rows.map(row => row.trim()).filter(Boolean)
  if (field !== compactClosingField || !changes.length || changes.some(row => row === '无' ||
    /^- (?:本段变化|转场|首帧素材|表演|画面|声光)：/u.test(row))) return null
  return 5
}

function parseCompactTemplate(source: string): SwsPromptLayout | null {
  const marks: SwsPromptSection[] = []
  let offset = 0
  for (const line of source.split('\n')) {
    if ((CREW_COMPACT_PARTS as readonly string[]).includes(line) || line.startsWith(compactSoundHeading) || /^镜头\d+｜/u.test(line)) {
      marks.push({ heading: line, body: '', start: offset, end: 0 })
    } else if (knownParts.has(headingText(line))) return null
    offset += line.length + 1
  }
  if (marks.length < 6) return null
  const [opening, references, sound, shots] = marks
  const closing = marks[marks.length - 1]
  if (opening.start !== 0 || opening.heading !== CREW_COMPACT_PARTS[0] || references.heading !== CREW_COMPACT_PARTS[1]
    || shots.heading !== CREW_COMPACT_PARTS[2]
    || closing.heading !== CREW_COMPACT_PARTS[3]) return null
  marks.forEach((section, i) => {
    section.end = marks[i + 1]?.start ?? source.length
    section.body = source.slice(section.start + section.heading.length, section.end).trim()
  })
  const layoutVersion = compactClosingVersion(closing.body)
  if (!layoutVersion || sound.heading !== compactSoundHeading + compactSoundPolicies[layoutVersion]
    || !hasFields(opening.body, CREW_WORLD_FIELDS) || sound.body || shots.body || !references.body
    || marks.slice(0, -1).some(section => /^- 本段变化：/mu.test(section.body))) return null
  sound.heading = compactSoundHeading
  sound.body = compactSoundPolicies[layoutVersion]

  const timing = marks.slice(4, -1)
  let elapsed = 0
  for (const [i, shot] of timing.entries()) {
    const match = compactShotHeading.exec(shot.heading)
    if (!match || match[1] !== String(i + 1).padStart(2, '0') || Number(match[2]) !== elapsed
      || !Number.isSafeInteger(Number(match[3])) || Number(match[3]) <= elapsed) return null
    elapsed = Number(match[3])
    const groups = [...shot.body.matchAll(/^- (表演|画面|声光)：[ \t]*$/gmu)]
    if (groups.length !== CREW_COMPACT_SHOT_GROUPS.length || groups.some((group, j) =>
      group[1] !== CREW_COMPACT_SHOT_GROUPS[j] || !shot.body.slice(group.index! + group[0].length, groups[j + 1]?.index).trim())) return null
    if (/^- (转场|首帧素材)：/mu.test(shot.body.slice(groups[0].index))) return null
    const prefix = shot.body.slice(0, groups[0].index).trim().split('\n').filter(Boolean)
    if (prefix.at(-1)?.startsWith('- 首帧素材：')) {
      if (i !== 0 || !/^- 首帧素材：\S.*（已绑定）$/u.test(prefix.pop()!)) return null
    }
    if (prefix.length) {
      if (!/^- 转场：\S/u.test(prefix.shift()!)) return null
      if (i === 0 ? prefix.length > 0 : !hasFields(prefix.join('\n'), CREW_WORLD_FIELDS)) return null
      if (prefix.some(line => /^- (转场|首帧素材)：/u.test(line))) return null
    }
  }
  return { template: 'video-prompt-template/v2', layoutVersion, mode: timing.length === 1 ? 'single' : 'multi',
    sections: marks, references, sound, timing, environment: opening }
}

/** Both saved and current layouts remain readable without rewriting their prose. */
export function parseSwsPromptLayout(value: string): SwsPromptLayout | null {
  const source = value.replace(/\r\n/g, '\n')
  if (!source || source !== source.trim()) return null
  if (source.startsWith(CREW_COMPACT_PARTS[0] + '\n')) return parseCompactTemplate(source)
  return parseVideoTemplateV2(source, true, true) ?? parseVideoTemplateV2(source, true) ?? parseVideoTemplateV2(source) ?? parseVideoTemplate(source)
}

/** Read the shot clock, never durations in dialogue, directions or a node title. */
export function crewVideoPromptDuration(meta: Record<string, unknown>, prompt: string): number | undefined {
  if (!meta.crewKey || typeof meta.crewItemId !== 'string' || !meta.crewItemId.startsWith('unit:')) return undefined
  const text = prompt.replace(/\r\n/g, '\n').trim()
  if (text.startsWith(CREW_COMPACT_PARTS[0] + '\n')) {
    const rows = text.split('\n')
    const start = rows.indexOf(CREW_COMPACT_PARTS[2]), end = rows.indexOf(CREW_COMPACT_PARTS[3], start + 1)
    if (start < 0 || end < 0) return undefined
    let seconds = 0
    const shots = rows.slice(start + 1, end).filter(row => /^镜头\d+｜/u.test(row))
    for (const [index, row] of shots.entries()) {
      const match = compactShotHeading.exec(row)
      if (!match || Number(match[1]) !== index + 1 || Number(match[2]) !== seconds || Number(match[3]) <= seconds || !Number.isSafeInteger(Number(match[3]))) {
        return undefined
      }
      seconds = Number(match[3])
    }
    return seconds > 0 && Number.isSafeInteger(seconds) ? seconds : undefined
  }
  if (meta.crewSourcePrompt === prompt && typeof meta.crewAuthoredDuration === 'number') return meta.crewAuthoredDuration
  const last = parseSwsPromptLayout(text)?.timing.at(-1)?.body.split('\n')[0]
  const range = last?.match(/^-[ \t]+\d+(?:\.\d+)?s\s*[–—-]\s*(\d+(?:\.\d+)?)s/u)
  return range ? Number(range[1]) : undefined
}
export function swsSoundValid(layout: SwsPromptLayout | null): boolean {
  if (!layout) return false
  switch (layout.layoutVersion) {
    case 5:
    case 4: return layout.sound.body === compactSoundPolicies[layout.layoutVersion]
    case 3: return hasFixedSoundPolicy(layout.sound.body)
    case 2: return hasV2Sound(layout.sound.body)
    case 1: return layout.sound.body.includes(VIDEO_TEMPLATE_NO_MUSIC) || layout.sound.body.includes(CREW_SOUND_POLICY)
  }
}
export type SwsPromptLayoutDiagnosis = { code: 'video_unit_prompt_empty' | 'video_unit_prompt_whitespace' | 'video_unit_prompt_layout'; message: string }
export function diagnoseSwsPromptLayout(value: string): SwsPromptLayoutDiagnosis | null {
  if (parseSwsPromptLayout(value)) return null
  if (!value.trim()) return { code: 'video_unit_prompt_empty', message: sourceText('completeThePromptUsingTheCurrentTemplate') }
  if (value !== value.trim()) return { code: 'video_unit_prompt_whitespace', message: sourceText('promptsMustNotStartOrEndWithWhitespace') }
  if (value.startsWith(CREW_COMPACT_PARTS[0])) return { code: 'video_unit_prompt_layout', message: sourceText('keepCompactCrewPromptSections') }
  return { code: 'video_unit_prompt_layout', message: sourceText('keepTheFullTemplateOutlineFiveGlobalSections') }
}
