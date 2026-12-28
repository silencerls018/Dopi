import { defaultAssetAspect } from '../../../electron/shared/drama/assetFraming'
import { withFilmAspect } from '../../../electron/shared/drama/filmTemplate'
import { studioKey } from '../../../electron/shared/drama/studioPrompt'
import { aspectControlChoice, type DynamicModelControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { parseAspectRatioValue } from '../generationCanvas/nodes/aspectRatio'
import { isReferenceAspectControl, referenceAspectPatch } from './referenceAspect'
import type { DramaAsset } from './model'
import type { DramaImageWriting } from './generationWriting'
import type { StudioGenerationSeed } from './studio/recipe'

type FrameAsset = Pick<DramaAsset, 'id' | 'category'>
type Values = Record<string, unknown>
export type AssetAspectPatches = Record<string, Values>
const labels = { character: '人物', scene: '场景', prop: '道具' }

/** Vendors can store an opaque option, a named ratio or actual pixel dimensions. */
function selectedAspect(control: DynamicModelControl, value: unknown) {
  const known = aspectControlChoice(control, value)
  if (known) return known
  const pixels = typeof value === 'string' && /^(\d+)\s*[x×*]\s*(\d+)$/iu.exec(value.trim())
  if (!pixels) return
  const width = Number(pixels[1]), height = Number(pixels[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || !width || !height) return
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a
  const divisor = gcd(width, height)
  return (width / divisor) + ':' + (height / divisor)
}

/** Resolve the real option for each input mode before preview. Only those vendor keys
 * are persisted for mixed batches; the first card's shape must not leak to the rest. */
export function planAssetAspects(assets: FrameAsset[], controlsFor: (index: number) => DynamicModelControl[],
  meta: Values, manualKey?: string, sourceRatio = 0) {
  const overrides = new Map<string, string>()
  const summary = new Set<string>()
  const warnings = new Set<string>()
  const keys = new Set<string>()
  const patches = new Map<string, Values>()
  let first: Values | undefined
  let mixed = false
  let manual: string | undefined
  if (manualKey) for (let i = 0; i < assets.length; i++) {
    const control = controlsFor(i).find(c => c.key === manualKey)
    if (control) {
      manual = selectedAspect(control, meta[manualKey])
      break
    }
  }
  for (const [index, asset] of assets.entries()) {
    const controls = controlsFor(index)
    const original = defaultAssetAspect(asset.category)
    const requested = manualKey ? parseAspectRatioValue(manual) : sourceRatio || parseAspectRatioValue(original)
    const options = controls.filter(isReferenceAspectControl)
    for (const option of options) keys.add(option.key)
    const chosen = options.find(c => c.key === manualKey) ?? options[0]
    // An explicit "automatic" option has no fixed shape. Never replace it with a category value.
    const patch = manualKey && !requested && chosen && meta[chosen.key] !== undefined
      ? { [chosen.key]: meta[chosen.key] } : referenceAspectPatch(options, requested ?? 0, meta)
    const control = options.find(c => Object.hasOwn(patch, c.key))
    const actual = control && selectedAspect(control, patch[control.key])
    const label = labels[asset.category]
    const effective = parseAspectRatioValue(actual)
    const setting = control ? { [control.key]: patch[control.key] } : {}
    patches.set(asset.id, setting)
    if (!first) first = setting
    else if (JSON.stringify(first) !== JSON.stringify(setting)) mixed = true
    if (!effective || !actual) {
      if (!manualKey) warnings.add(label + '画幅由模型决定')
      continue
    }
    summary.add(label + ' ' + actual)
    if (manualKey || sourceRatio || effective !== parseAspectRatioValue(original)) overrides.set(asset.id, actual)
    if (!sourceRatio && requested && Math.abs(effective / requested - 1) > 0.001) {
      warnings.add(label + '不支持 ' + (manual ?? original) + '，已选 ' + actual)
    }
  }
  const message = [...warnings]
  if (mixed && summary.size) message.unshift('分项画幅 · ' + [...summary].join(' · ') + (manualKey ? '' : '。手选画幅可统一设置'))
  return { first, overrides, keys, byAsset: mixed ? Object.fromEntries(patches) : undefined,
    message: message.join('。') }
}

/** Only adjust a generated template in the review copy. Manual drafts and other Skills own their text. */
export function framedWriting(writing: DramaImageWriting, asset: DramaAsset, ratio?: string, selectedSkill?: string) {
  if (!ratio || writing.editedFrom) return writing
  const profile = writing.profile
  const original = profile.mode === 'asset' && profile.source === '资产提示词' &&
    asset.prompt === asset.sourcePrompt && (asset.writingProfile ?? asset.importedWritingProfile)?.mode === 'builtin'
  const studio = profile.mode === 'asset' && selectedSkill === '' && writing.promptSkillId === '' &&
    asset.studio?.texts[studioKey(asset.statePrompts?.[0]?.label ?? '', '')]?.structured
  if (profile.mode !== 'builtin' && !original && !studio) return writing
  const prompt = withFilmAspect(writing.prompt, ratio)
  return prompt === writing.prompt ? writing : { ...writing, prompt }
}

/** The advanced panel opens with a copy of the card. Once edited, the local text wins. */
export function frameStudioDraft(drafts: Record<string, string>, asset: FrameAsset, seed?: StudioGenerationSeed, ratio?: string) {
  if (seed?.filmTemplate && seed.id === asset.id && drafts[asset.id] === seed.prompt)
    drafts[asset.id] = withFilmAspect(seed.prompt, ratio ?? defaultAssetAspect(asset.category))
}
