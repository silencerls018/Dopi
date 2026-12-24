import { useSyncExternalStore } from 'react'
import { CREW_COMPACT_PARTS, CREW_COMPACT_SHOT_GROUPS } from '../../../electron/shared/crewPromptPresentation'

export type VideoPromptHeadingTone =
  | 'overview' | 'setup' | 'atmosphere' | 'blocking' | 'sound'
  | 'lens' | 'camera' | 'composition' | 'action' | 'detail' | 'lighting' | 'shot' | 'custom'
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
  custom: ['#315bb1', '#9ebcff'],
}
export const VIDEO_PROMPT_SECTION_COLORS = Object.entries(palette)
  .filter(([tone]) => !['shot', 'custom'].includes(tone)).map(([, pair]) => pair[0])

export function promptToneColor(tone: VideoPromptHeadingTone): string {
  return palette[tone][0]
}

// Stable IDs retain user preferences; order and hierarchy follow prompt-template-body.md.
function section(
  id: string, title: string, tone: VideoPromptHeadingTone, parent: string | null, defaultCollapsed = false,
): VideoPromptSectionRule {
  const [color, darkColor] = palette[tone]
  return { id: 'prompt-section-' + id, title, tone, color, darkColor, defaultCollapsed,
    parentId: parent === null ? null : 'prompt-section-' + parent }
}

const defaults = [
  section('entry', CREW_COMPACT_PARTS[0], 'blocking', null, true),
  section('assets', CREW_COMPACT_PARTS[1], 'setup', null, true),
  section('audio-rule', '声音规则', 'sound', 'assets'),
  section('shots', CREW_COMPACT_PARTS[2], 'overview', null),
  section('timed-shot', '镜头', 'shot', 'shots'),
  section('scene-cut', '转场', 'blocking', 'timed-shot'),
  section('source-frame', '首帧素材', 'setup', 'timed-shot'),
  section('performance', CREW_COMPACT_SHOT_GROUPS[0], 'action', 'timed-shot'),
  section('picture', CREW_COMPACT_SHOT_GROUPS[1], 'camera', 'timed-shot', true),
  section('sound-light', CREW_COMPACT_SHOT_GROUPS[2], 'sound', 'timed-shot', true),
  section('exit', CREW_COMPACT_PARTS[3], 'blocking', null, true),
]

export const VIDEO_PROMPT_SECTION_STORAGE_KEY = 'oxlyc.video-prompt-sections.compact.v1'
const listeners = new Set<() => void>()
let cached: VideoPromptSectionRule[] | null = null
const hex = /^#[0-9a-f]{6}$/iu
export const defaultVideoPromptSectionRules = (): VideoPromptSectionRule[] => defaults.map(rule => ({ ...rule }))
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
  return rules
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

export function readVideoPromptSectionRules(): VideoPromptSectionRule[] {
  if (cached) return cached
  if (typeof window === 'undefined') return defaults
  try {
    const raw = window.localStorage.getItem(VIDEO_PROMPT_SECTION_STORAGE_KEY)
    cached = raw === null ? defaultVideoPromptSectionRules() : normalizeVideoPromptSectionRules(JSON.parse(raw))
  } catch { cached = defaultVideoPromptSectionRules() }
  return cached
}

export function setVideoPromptSectionRules(rules: readonly VideoPromptSectionRule[]): void {
  cached = normalizeVideoPromptSectionRules(rules)
  try { window.localStorage.setItem(VIDEO_PROMPT_SECTION_STORAGE_KEY, JSON.stringify(cached)) } catch { /* Live editors still update. */ }
  listeners.forEach(listener => listener())
}
export function subscribeVideoPromptSectionRules(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.storageArea === window.localStorage && (event.key === VIDEO_PROMPT_SECTION_STORAGE_KEY || event.key === null)) {
    cached = null
    listeners.forEach(listener => listener())
  }
})
export const useVideoPromptSectionRules = (): VideoPromptSectionRule[] => useSyncExternalStore(
  subscribeVideoPromptSectionRules, readVideoPromptSectionRules, () => defaults,
)

export function createVideoPromptSectionRule(title = '', parentId: string | null = null): VideoPromptSectionRule {
  return { id: `prompt-section-${crypto.randomUUID()}`, title, parentId, tone: 'custom', color: palette.custom[0], darkColor: palette.custom[1], defaultCollapsed: false }
}
