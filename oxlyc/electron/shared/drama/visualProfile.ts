import type { DramaAsset, DramaLibrary } from './model'
import { palettePrompt, readDramaPalette, type DramaPalette, type PalettePack } from './palette'
import { paletteAdvice, sharedStyle, verifiedPaletteId, type PaletteAdvice } from './palette/recommend'

export const visualFieldLabels = {
  era: '时代与地域', world: '世界观', genre: '影片类型', art: '美术风格',
  wardrobe: '服装材质', architecture: '空间建筑', camera: '摄影质感', avoid: '排除元素',
} as const

export type VisualKey = keyof typeof visualFieldLabels
export const visualKeys = Object.keys(visualFieldLabels) as VisualKey[]
export type VisualField = {
  value: string
  en?: string
  source: 'fact' | 'inference' | 'manual'
  quote?: string
  paletteId?: string
  locked?: boolean
}
export interface DramaVisualProfile {
  fields?: Partial<Record<VisualKey, VisualField>>
  palette?: DramaPalette
  autoPalette?: PaletteAdvice
  paletteLocked?: boolean
  /** An asset can opt out of a project palette without copying the whole profile. */
  noPalette?: boolean
}

export const visualValueLimit = 260
export const visualQuoteLimit = 180
export function visualText(value: unknown, limit = visualValueLimit) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/[\p{Cc}\s]+/gu, ' ').trim()
  return text.length <= limit ? text : ''
}
export function visualObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Validate on disk, import, and IPC boundaries. Unrecognized keys never reach a prompt. */
export function readVisualProfile(value: unknown): DramaVisualProfile | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const data = visualObject(value)
  const raw = visualObject(data.fields)
  const fields: NonNullable<DramaVisualProfile['fields']> = {}
  for (const key of visualKeys) {
    const item = visualObject(raw[key])
    const { source } = item
    if (source !== 'manual' && source !== 'fact' && source !== 'inference') continue
    const text = visualText(item.value)
    if (!text && (source !== 'manual' || item.value !== '')) continue
    const en = text && visualText(item.en)
    const quote = visualText(item.quote, visualQuoteLimit)
    if (source !== 'manual' && !quote) continue
    const paletteId = (key === 'genre' || key === 'art') && quote && source !== 'manual' && verifiedPaletteId(item.paletteId)
    fields[key] = { value: text, source, ...(quote && { quote }), ...(en && { en }), ...(paletteId && { paletteId }), ...(item.locked === true && { locked: true }) }
  }
  const palette = data.noPalette === true ? undefined : readDramaPalette(data.palette)
  const auto = visualObject(data.autoPalette)
  const choice = readDramaPalette(auto.choice)
  const basis = visualText(auto.basis, 180)
  const origin = auto.origin
  return {
    ...(basis && choice && (origin === 'agent' || origin === 'style') && { autoPalette: { choice, basis, origin } }),
    ...(Object.keys(fields).length && { fields }),
    ...(palette && { palette }), ...(data.noPalette === true && { noPalette: true }),
    ...(data.paletteLocked === true && { paletteLocked: true }),
  }
}

export function restoreVisualProfiles(library: DramaLibrary, pack?: PalettePack): DramaLibrary {
  const { visualProfile, ...rest } = library
  const project = readVisualProfile(visualProfile)
  const assets = library.assets.map(asset => {
    if (asset.visualProfile === undefined) return asset
    const { visualProfile: saved, ...base } = asset
    const restored = readVisualProfile(saved)
    return restored ? { ...base, visualProfile: restored } : base
  })
  return bindProjectPalette({ ...rest, ...(project && { visualProfile: project }), assets }, pack)
}

/** Bind once at project boundaries. Browsing or updating a shelf must not recolor an open project. */
export function bindProjectPalette(library: DramaLibrary, pack?: PalettePack): DramaLibrary {
  const project = library.visualProfile
  if (project?.noPalette || project?.palette || project?.paletteLocked) return library
  const autoPalette = paletteAdvice(project?.fields ? project : sharedStyle(library), pack)
  if (!autoPalette || project?.autoPalette === autoPalette ||
      (!project?.fields && project?.autoPalette?.basis === autoPalette.basis)) return library
  return { ...library, visualProfile: { ...project, autoPalette } }
}

/** Local overrides are sparse. In particular, a change to a lens never freezes the other fields. */
export function mergeVisualProfile(project: DramaVisualProfile | undefined, local: DramaVisualProfile | undefined): DramaVisualProfile {
  const fields = { ...project?.fields, ...local?.fields }
  const autoPalette = local?.noPalette || local?.palette || project?.palette || project?.noPalette ? undefined
    : project?.paletteLocked || !project?.fields ? project?.autoPalette : paletteAdvice(project)
  const palette = local?.noPalette ? undefined : local?.palette ?? (project?.noPalette ? undefined : project?.palette ?? autoPalette?.choice)
  const disabled = local?.noPalette || (!local?.palette && project?.noPalette)
  return { ...(Object.keys(fields).length && { fields }), ...(palette && { palette }), ...(autoPalette && { autoPalette }),
    ...(disabled && { noPalette: true }) }
}

export function visualKeyApplies(key: VisualKey, asset: DramaAsset) {
  if (key === 'wardrobe') return asset.category === 'character'
  if (key === 'architecture') return asset.category === 'scene'
  return true
}

function relevantFields(profile: DramaVisualProfile, asset: DramaAsset) {
  return visualKeys.flatMap(key => {
    const item = profile.fields?.[key]
    return visualKeyApplies(key, asset) && item?.value ? [{ key, ...item }] : []
  })
}

/** Compact, category-specific writing context. The agent decides how to fit the user's Skill. */
export function visualWritingContext(project: DramaVisualProfile | undefined, asset: DramaAsset) {
  const effective = mergeVisualProfile(readVisualProfile(project), readVisualProfile(asset.visualProfile))
  const fields = relevantFields(effective, asset).map(({ key, value, en, source }) =>
    [visualFieldLabels[key], { value, ...(en && { en }), source }])
  const palette = effective.palette && palettePrompt(effective.palette)
  return fields.length || palette ? { visualDesign: { ...Object.fromEntries(fields), ...(palette && { palette }) } } : {}
}

export const visualWritingRule = 'visualDesign 是本项目与本项合并的美术参考。仅使用适合当前画面的信息，保留所选写词规则的格式。inference 是可选的推断，不作剧情事实。不可把场景建筑写成人物背景，换装仅按底图和衣物要求，禁止从其他项目带入时代或风格。'
export { filmWritingRule as visualSubjectRule } from './filmTemplate'

/** A selected writer owns its format, even if it shares a name with a bundled example. */
export function isVisualWriter(profile?: { mode: string; source: string }) {
  return !profile || profile.mode === 'builtin'
}

/** Used only by the structured editor. A plain-text template never enters this function. */
export function visualPrompt(profile: DramaVisualProfile | undefined, asset: DramaAsset): string {
  if (!profile) return ''
  const clauses = relevantFields(profile, asset).map(({ key, value, en }) => {
    const body = en || value
    const chinese = /\p{Script=Han}/u.test(body)
    const prefix = key === 'avoid' ? (chinese ? '避免出现' : 'Avoid ') : ''
    const stop = /[.!?。！？]$/u.test(body) ? '' : chinese ? '。' : '.'
    return prefix + body + stop
  })
  return [[...new Set(clauses)].join(' '), profile.palette && palettePrompt(profile.palette)].filter(Boolean).join('\n\n')
}
