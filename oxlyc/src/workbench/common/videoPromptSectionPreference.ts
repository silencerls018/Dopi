import { useSyncExternalStore } from 'react'
import { CREW_COMPACT_PARTS, CREW_COMPACT_SHOT_GROUPS, CREW_FRAME_PARTS, CREW_WORLD_FIELDS, CREW_WORLD_END, CREW_WORLD_SETUP } from '../../../electron/shared/crewPromptPresentation'

export type VideoPromptHeadingTone =
  | 'overview' | 'setup' | 'atmosphere' | 'blocking' | 'sound'
  | 'lens' | 'camera' | 'composition' | 'action' | 'detail' | 'lighting' | 'part' | 'shot' | 'custom'
export type VideoPromptSectionRule = {
  id: string
  parentId: string | null
  title: string
  color: string
  darkColor: string
  defaultCollapsed: boolean
  tone: VideoPromptHeadingTone
}
const palette: Record<VideoPromptHeadingTone, [string, string]> = {
  overview: ['#315bb1', '#9ebcff'], setup: ['#8b4b87', '#d8a8d5'], atmosphere: ['#24694a', '#8ecdaa'],
  blocking: ['#996019', '#e0b676'], sound: ['#246e81', '#84c9dc'], lens: ['#654bb1', '#b9a7f0'],
  camera: ['#b14c35', '#f4a18d'], composition: ['#537124', '#b4ce88'], action: ['#a43868', '#ed9cc2'],
  detail: ['#3f729e', '#94badc'], lighting: ['#896e0f', '#dcca7e'], shot: ['#414e77', '#acb8df'],
  part: ['#292826', '#eeece8'], custom: ['#315bb1', '#9ebcff'],
}
export const VIDEO_PROMPT_SECTION_COLORS = Object.entries(palette)
  .filter(([tone]) => !['part', 'shot', 'custom'].includes(tone)).map(([, pair]) => pair[0])

export function promptToneColor(tone: VideoPromptHeadingTone): string {
  return palette[tone][0]
}

// Stable IDs retain user preferences; order and hierarchy follow prompt-template-body.md.
type RuleDefinition = [string, string, VideoPromptHeadingTone, string | null, VideoPromptHeadingTone?]
const frameTree: RuleDefinition[] = [
  ['0', CREW_FRAME_PARTS[0], 'part', null],
  ['3', '分镜顺场', 'overview', '0'], ['4', '场景与角色设定', 'setup', '0'],
  ['5', '现场气氛与环境活动', 'atmosphere', '0'],
  ['air', '空气与天气效果', 'custom', '5'], ['activity', '场景元素与环境活动', 'custom', '5'],
  ['6', '场面调度基准与本段起始状态', 'blocking', '0'],
  ['initial-positions', '本段起始站位与状态', 'custom', '6'], ['axis', '轴线基准', 'custom', '6'], ['eyelines', '视线基准', 'custom', '6'],
  ['7', '声音设计', 'sound', '0'], ['sound-policy', '固定声音规则', 'custom', '7'], ['ambience', '环境声', 'custom', '7'],
  ['1', '第二部分：逐镜描述', 'part', null], ['2', '镜头', 'shot', '1'],
  ['10', '起幅画面', 'composition', '2'],
  ['opening-camera', '机位与角度', 'custom', '10'], ['opening-framing', '景别与构图', 'custom', '10'],
  ['spatial-layers', '空间层次', 'custom', '10'],
  ['foreground', '前景', 'custom', 'spatial-layers'], ['midground', '中间层', 'custom', 'spatial-layers'], ['background', '背景', 'custom', 'spatial-layers'],
  ['opening-state', '起始状态', 'custom', '10'], ['first-frame', '首帧素材', 'custom', '10'],
  ['11', '动作与表演', 'action', '2'], ['8', '运镜与焦点', 'lens', '2'],
  ['lens-depth', '镜头类型', 'custom', '8'], ['movement', '摄影机运动与变焦', 'custom', '8'], ['focus', '焦点调度', 'custom', '8', 'detail'],
  ['9', '落幅画面', 'camera', '2'], ['ending-state', '结束构图与状态', 'custom', '9'],
  ['12', '声音细节', 'detail', '2'], ['foley', '拟音/声画关系', 'custom', '12'],
  ['13', '灯光设计', 'lighting', '2'], ['lighting-base', '基础布光', 'custom', '13'], ['lighting-change', '光影变化', 'custom', '13'],
]
function makeRules(tree: RuleDefinition[]): VideoPromptSectionRule[] {
  const rules: VideoPromptSectionRule[] = []
  for (const [suffix, title, tone, parentSuffix, colorTone] of tree) {
    const parentId = parentSuffix === null ? null : `prompt-section-${parentSuffix}`
    const parent = rules.find(rule => rule.id === parentId)
    const colors = colorTone ? palette[colorTone] : tone === 'custom' && parent ? [parent.color, parent.darkColor] : palette[tone]
    rules.push({ id: `prompt-section-${suffix}`, parentId, title, tone, color: colors[0], darkColor: colors[1], defaultCollapsed: false })
  }
  return rules
}

const stateRows = (id: string): RuleDefinition[] => CREW_WORLD_FIELDS.map((name, i) => [`${id}-${i}`, name, 'custom', id])
export type PromptSectionFormat = 'legacy' | 'compact'
const compactDefaults = makeRules([
  ['entry', CREW_COMPACT_PARTS[0], 'blocking', null],
  ['assets', CREW_COMPACT_PARTS[1], 'setup', null],
  ['audio-rule', '声音规则', 'sound', 'assets'],
  ['shots', CREW_COMPACT_PARTS[2], 'overview', null],
  ['timed-shot', '镜头', 'shot', 'shots'],
  ['scene-cut', '转场', 'blocking', 'timed-shot'], ['source-frame', '首帧素材', 'setup', 'timed-shot'],
  ['performance', CREW_COMPACT_SHOT_GROUPS[0], 'action', 'timed-shot'],
  ['picture', CREW_COMPACT_SHOT_GROUPS[1], 'camera', 'timed-shot'],
  ['sound-light', CREW_COMPACT_SHOT_GROUPS[2], 'sound', 'timed-shot'],
  ['exit', CREW_COMPACT_PARTS[3], 'blocking', null],
]).map(rule => ({ ...rule, defaultCollapsed: ['entry', 'assets', 'picture', 'sound-light', 'exit']
  .some(id => rule.id === 'prompt-section-' + id) }))
const COMPACT_STORAGE_KEY = 'oxlyc.video-prompt-sections.compact.v1'
let compactCache: VideoPromptSectionRule[] | null = null
const frameDefaults = makeRules(frameTree)
const worldTree = frameTree.flatMap((row): RuleDefinition[] => {
  const [id] = row
  if (id === '0') return [[id, CREW_WORLD_SETUP, 'part', null]]
  if (['5', 'air', 'activity', 'initial-positions', 'axis', 'eyelines', 'ambience'].includes(id)) return []
  if (id === '6') return [['6', '本段起始状态', 'blocking', '0'], ...stateRows('6')]
  if (id === 'opening-state') return [
    ['transition', '时空转换', 'custom', '10'], ['reset', '转场起始状态', 'custom', '10'], ...stateRows('reset'),
    ['spatial-continuity', '空间衔接对照', 'custom', '10'],
  ]
  if (id === 'ending-state') return [
    [id, '结束构图', 'custom', '9'], ['physical-change', '状态变化', 'custom', '9'], ['movement-basis', '位移依据', 'custom', '9'],
  ]
  return [row]
})
const worldRules = makeRules([...worldTree, ['end', CREW_WORLD_END, 'part', null], ...stateRows('end')])
const archivedSpaceCheck = worldRules.find(rule => rule.id === 'prompt-section-spatial-continuity')!
const defaults = worldRules.filter(rule => rule !== archivedSpaceCheck)

export const VIDEO_PROMPT_SECTION_STORAGE_KEY = 'oxlyc.video-prompt-sections.v6'
const PRIOR_WORLD_TREE_KEY = 'oxlyc.video-prompt-sections.v5'
const PRIOR_FRAME_TREE_KEY = 'oxlyc.video-prompt-sections.v4'
const PREVIOUS_STORAGE_KEY = 'oxlyc.video-prompt-sections.v3'
const FRAME_STORAGE_KEY = 'oxlyc.video-prompt-sections.v2'
const LEGACY_STORAGE_KEY = 'oxlyc.video-prompt-sections.v1'
const previousTitles: Record<string, string> = {
  'prompt-section-0': '第一部分：全场全局设定', 'prompt-section-6': '场面调度',
  'prompt-section-8': '焦段与焦点', 'prompt-section-9': '机位与运镜',
  'prompt-section-10': '景别与构图', 'prompt-section-lens-depth': '焦段与景深',
}

/** Saved prompts remain readable; user-renamed or removed rules stay authoritative. */
export function videoPromptSectionTitles(rule: VideoPromptSectionRule): string[] {
  const builtin = defaults.find(item => item.id === rule.id)
  const previous = previousTitles[rule.id]
  const old = frameDefaults.find(item => item.id === rule.id)
  if (!builtin || (rule.title !== builtin.title && rule.title !== old?.title)) return [rule.title]
  const titles = [...new Set([rule.title, builtin.title, ...(old ? [old.title] : [])])]
  if (!previous) return titles
  // The plain title is now an opening-frame child, not the old top-level group.
  return [...titles, rule.id === 'prompt-section-10' ? `${previous} / Shot Size & Composition` : previous]
}

function migrateFrameTitles(value: unknown): VideoPromptSectionRule[] {
  return normalizeVideoPromptSectionRules(value).map(rule => {
    const builtin = frameDefaults.find(item => item.id === rule.id)
    return builtin && rule.title === previousTitles[rule.id] ? { ...rule, title: builtin.title } : rule
  })
}
const listeners = new Set<() => void>()
let cached: VideoPromptSectionRule[] | null = null
const hex = /^#[0-9a-f]{6}$/iu
export const defaultVideoPromptSectionRules = (format: PromptSectionFormat = 'legacy'): VideoPromptSectionRule[] => (format === 'compact' ? compactDefaults : defaults).map(rule => ({ ...rule }))
export const normalizeVideoPromptTitle = (title: string): string => title.trim().replace(/\s*\/\s*/gu, ' / ').replace(/[：:]/gu, ':').replace(/\s+/gu, ' ').toLowerCase()

export function videoPromptSectionDarkColor(color: string): string {
  const pair = Object.values(palette).find(item => item[0].toLowerCase() === color.toLowerCase())
  if (pair) return pair[1]
  // Preserve the selected hue while lifting dark colors for the dark theme; no second picker is needed.
  return '#' + [1, 3, 5].map(index => Math.round(parseInt(color.slice(index, index + 2), 16) * .58 + 255 * .42).toString(16).padStart(2, '0')).join('')
}

export function normalizeVideoPromptSectionRules(value: unknown): VideoPromptSectionRule[] {
  if (!Array.isArray(value)) return defaultVideoPromptSectionRules()
  const ids = new Set<string>()
  const rules = value.flatMap((entry, index): VideoPromptSectionRule[] => {
    if (!entry || typeof entry !== 'object') return []
    const source = entry as Partial<VideoPromptSectionRule>
    let id = typeof source.id === 'string' && source.id ? source.id : `prompt-section-import-${index}`
    while (ids.has(id)) id += '-duplicate'
    ids.add(id)
    const tone = source.tone && Object.prototype.hasOwnProperty.call(palette, source.tone) ? source.tone : 'custom'
    const color = hex.test(source.color ?? '') ? source.color! : palette[tone][0]
    return [{ id, parentId: typeof source.parentId === 'string' ? source.parentId : null,
      title: typeof source.title === 'string' ? source.title.slice(0, 200).replace(/[\r\n]/gu, '') : '', tone, color, defaultCollapsed: source.defaultCollapsed === true,
      darkColor: hex.test(source.darkColor ?? '') ? source.darkColor! : videoPromptSectionDarkColor(color) }]
  })
  const byId = new Map(rules.map(rule => [rule.id, rule]))
  for (const rule of rules) {
    if (rule.parentId && !byId.has(rule.parentId)) rule.parentId = null
    const seen = new Set([rule.id])
    let parent = rule.parentId
    while (parent) {
      if (seen.has(parent)) { rule.parentId = null; break }
      seen.add(parent)
      parent = byId.get(parent)?.parentId ?? null
    }
  }
  // Keep a personalized legacy heading, including a parent carrying custom children.
  return rules.filter(rule => rule.id !== archivedSpaceCheck.id
    || rules.some(child => child.parentId === rule.id)
    || Object.entries(archivedSpaceCheck).some(([key, original]) => rule[key as keyof VideoPromptSectionRule] !== original))
}

/** One-time data conversion. Retired default rows are dropped, never offered or used for display again. */
function migratePreviousRules(value: unknown): VideoPromptSectionRule[] {
  if (!Array.isArray(value)) return defaultVideoPromptSectionRules()
  const previousDefaultTitles = [
    '第一部分：全场全局设定', '第二部分：逐镜描述', '镜头{n} / Shot {n}',
    '分镜顺场 / Shot List Overview', '场景与角色设定 / Set & Character Setup (Active References)',
    '现场气氛与环境活动 / Atmosphere & Environmental Activity', '场面调度 / Master Blocking', '声音设计 / Sound Design',
    '焦段与焦点 / Lens & Focus', '机位与运镜 / Camera Position & Movement', '景别与构图 / Shot Size & Composition',
    '动作与表演 / Action & Performance', '声音细节 / Sound Details', '灯光设计 / Lighting',
  ]
  const nearest = new Map<number, string>()
  const migrated = value.flatMap((entry): unknown[] => {
    if (!entry || typeof entry !== 'object' || entry.legacy === true) return []
    const builtin = frameDefaults.find(rule => rule.id === entry.id)
    const level = Number.isInteger(entry.level) && entry.level > 0 ? entry.level : 0
    const parentId = builtin ? builtin.parentId : (level ? nearest.get(level - 1) ?? null : null)
    if (typeof entry.id === 'string') nearest.set(level, entry.id)
    const title = builtin && entry.title === previousDefaultTitles[Number(builtin.id.replace('prompt-section-', ''))]
      ? builtin.title : entry.title
    return [{ ...entry, title, parentId }]
  })
  return normalizeVideoPromptSectionRules(migrated)
}

/** Upgrade untouched template branches once. Older keys remain an exact backup.
 * Deleted/renamed branches and user-added rules remain authoritative. */
function migrateTemplateStructure(value: unknown): VideoPromptSectionRule[] {
  const rules = normalizeVideoPromptSectionRules(value)
  const existingIds = new Set(Array.from({ length: 14 }, (_, index) => `prompt-section-${index}`)
    .concat(['prompt-section-lens-depth', 'prompt-section-focus']))
  const resolved = new Map<string, string>()
  const order = new Map<string, number>()
  for (const [index, builtin] of frameDefaults.entries()) {
    const parentId = builtin.parentId === null ? null : resolved.get(builtin.parentId)
    if (parentId === undefined) continue
    let rule = rules.find(item => item.id === builtin.id)
    if (!rule && !existingIds.has(builtin.id)) {
      // Reuse a matching custom child instead of duplicating it or losing its preferences.
      rule = rules.find(item => item.parentId === parentId && normalizeVideoPromptTitle(item.title) === normalizeVideoPromptTitle(builtin.title))
      if (!rule) { rule = { ...builtin, parentId }; rules.push(rule) }
    }
    if (rule?.parentId === parentId && normalizeVideoPromptTitle(rule.title) === normalizeVideoPromptTitle(builtin.title)) {
      resolved.set(builtin.id, rule.id)
      order.set(rule.id, index)
    }
  }
  const siblings = new Map<string | null, VideoPromptSectionRule[]>()
  for (const rule of rules) if (order.has(rule.id)) siblings.set(rule.parentId, [...(siblings.get(rule.parentId) ?? []), rule])
  for (const group of siblings.values()) group.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  // Only template slots are reordered. Custom entries retain their parent and slot.
  return rules.map(rule => order.has(rule.id) ? siblings.get(rule.parentId)!.shift()! : rule)
}

// Keep archived headings foldable when their former parents have been superseded.
export function rulesForVideoPromptMatching(rules: readonly VideoPromptSectionRule[]): readonly VideoPromptSectionRule[] {
  const start = rules.find(rule => rule.id === 'prompt-section-6')
  const historical = start?.title === '本段起始状态' ? frameDefaults.filter(old => !defaults.some(rule => rule.id === old.id)) : []
  if (rules.some(rule => rule.id === archivedSpaceCheck.parentId && rule.title === '起幅画面')
    && !rules.some(rule => rule.title === archivedSpaceCheck.title)) historical.push(archivedSpaceCheck)
  const retired = historical.filter(old => !rules.some(rule => rule.id === old.id))
  return retired.length ? [...rules, ...retired] : rules
}

export function videoPromptSectionEntries(rules: readonly VideoPromptSectionRule[]): Array<{ rule: VideoPromptSectionRule; level: number }> {
  const children = new Map<string | null, VideoPromptSectionRule[]>()
  for (const rule of rules) children.set(rule.parentId, [...(children.get(rule.parentId) ?? []), rule])
  const entries: Array<{ rule: VideoPromptSectionRule; level: number }> = []
  const stack = [...(children.get(null) ?? [])].reverse().map(rule => ({ rule, level: 0 }))
  const seen = new Set<string>()
  while (stack.length) {
    const entry = stack.pop()!
    if (seen.has(entry.rule.id)) continue
    seen.add(entry.rule.id)
    entries.push(entry)
    stack.push(...[...(children.get(entry.rule.id) ?? [])].reverse().map(rule => ({ rule, level: entry.level + 1 })))
  }
  return entries
}

export function videoPromptSectionSubtreeIds(rules: readonly VideoPromptSectionRule[], id: string): Set<string> {
  const ids = new Set([id])
  for (const { rule } of videoPromptSectionEntries(rules)) if (rule.parentId && ids.has(rule.parentId)) ids.add(rule.id)
  return ids
}

export function readVideoPromptSectionRules(format: PromptSectionFormat = 'legacy'): VideoPromptSectionRule[] {
  if (format === 'compact') {
    if (compactCache) return compactCache
    if (typeof window === 'undefined') return compactDefaults
    try {
      const raw = window.localStorage.getItem(COMPACT_STORAGE_KEY)
      const saved: unknown = raw === null ? null : JSON.parse(raw)
      compactCache = Array.isArray(saved) ? normalizeVideoPromptSectionRules(saved) : compactDefaults
    } catch { compactCache = compactDefaults }
    return compactCache
  }
  if (cached) return cached
  if (typeof window === 'undefined') return defaults
  try {
    const raw = window.localStorage.getItem(VIDEO_PROMPT_SECTION_STORAGE_KEY)
    if (raw !== null) cached = normalizeVideoPromptSectionRules(JSON.parse(raw))
    else {
      const previousWorld = window.localStorage.getItem(PRIOR_WORLD_TREE_KEY)
      const priorTree = previousWorld ?? window.localStorage.getItem(PRIOR_FRAME_TREE_KEY)
      const previous = priorTree === null ? window.localStorage.getItem(PREVIOUS_STORAGE_KEY) : null
      const frame = previous === null ? window.localStorage.getItem(FRAME_STORAGE_KEY) : null
      const legacy = previous === null && frame === null ? window.localStorage.getItem(LEGACY_STORAGE_KEY) : null
      const prior = priorTree === null ? null : normalizeVideoPromptSectionRules(JSON.parse(priorTree))
      cached = prior !== null ? prior : previous !== null ? migrateTemplateStructure(JSON.parse(previous))
        : frame !== null ? migrateTemplateStructure(migrateFrameTitles(JSON.parse(frame)))
          : legacy !== null ? migrateTemplateStructure(migratePreviousRules(JSON.parse(legacy))) : defaultVideoPromptSectionRules()
      if (priorTree !== null || previous !== null || frame !== null || legacy !== null) {
        // A saved custom tree is user-owned, including deleted rows and their order.
        if (previousWorld === null && cached.length === frameDefaults.length && cached.every((rule, index) =>
          Object.entries(frameDefaults[index]).every(([key, value]) => rule[key as keyof VideoPromptSectionRule] === value))) cached = defaultVideoPromptSectionRules()
        cached = cached.map(rule => rule.id === 'prompt-section-0' && rule.title === CREW_FRAME_PARTS[0]
          ? { ...rule, title: CREW_WORLD_SETUP } : rule)
        window.localStorage.setItem(VIDEO_PROMPT_SECTION_STORAGE_KEY, JSON.stringify(cached))
      }
    }
  } catch { cached = defaultVideoPromptSectionRules() }
  return cached
}
export function setVideoPromptSectionRules(rules: readonly VideoPromptSectionRule[], format: PromptSectionFormat = 'legacy'): void {
  if (format === 'compact') {
    compactCache = normalizeVideoPromptSectionRules(rules)
    try { window.localStorage.setItem(COMPACT_STORAGE_KEY, JSON.stringify(compactCache)) } catch { /* Session settings still apply. */ }
    listeners.forEach(listener => listener())
    return
  }
  cached = normalizeVideoPromptSectionRules(rules)
  try { window.localStorage.setItem(VIDEO_PROMPT_SECTION_STORAGE_KEY, JSON.stringify(cached)) } catch { /* Live editors still update. */ }
  listeners.forEach(listener => listener())
}
export function subscribeVideoPromptSectionRules(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.storageArea === window.localStorage && (event.key === VIDEO_PROMPT_SECTION_STORAGE_KEY || event.key === COMPACT_STORAGE_KEY || event.key === null)) {
    cached = null
    compactCache = null
    listeners.forEach(listener => listener())
  }
})
export const useVideoPromptSectionRules = (format: PromptSectionFormat = 'legacy'): VideoPromptSectionRule[] => useSyncExternalStore(
  subscribeVideoPromptSectionRules, () => readVideoPromptSectionRules(format), () => format === 'compact' ? compactDefaults : defaults,
)
export function createVideoPromptSectionRule(title = '', parentId: string | null = null): VideoPromptSectionRule {
  return { id: `prompt-section-${crypto.randomUUID()}`, title, parentId, tone: 'custom', color: palette.custom[0], darkColor: palette.custom[1], defaultCollapsed: false }
}
