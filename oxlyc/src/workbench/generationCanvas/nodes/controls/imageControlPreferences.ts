import type { DynamicModelControl } from './parameterControlModel'
import { IMAGE_PORTRAIT_RATIOS } from '../../../../../electron/shared/imagePortraitRatios'
import { normalizeAspectRatioToWH } from '../aspectRatio'

const HIDDEN_RATIOS = new Set(['2:1', '3:1', '1:3', '4:5', '5:4'])
const QUALITY_LABELS: Record<string, string> = { auto: '自动', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', standard: '标准', hd: '高清' }
const valueOf = (option: DynamicModelControl['options'][number]) => typeof option === 'string' ? option : option.value
const normalized = (value: unknown) => String(value).replace(/\s/g, '').toLowerCase()

/** Workbench defaults, applied to supported options without changing provider contracts. */
export function applyImageControlPreferences(controls: DynamicModelControl[]): DynamicModelControl[] {
  return controls.map(control => {
    // Native account tools own their complete option list and defaults; API UI preferences must not rewrite them.
    if (control.key.startsWith('native_') || control.key.startsWith('codex_prompt_')) return control
    const isQuality = /quality|画质|质量/i.test(`${control.key} ${control.label}`)
    const options = control.options.filter(option => !HIDDEN_RATIOS.has(normalized(valueOf(option)))).map(option => {
      const value = valueOf(option)
      const chinese = isQuality ? QUALITY_LABELS[normalized(value)] : undefined
      return chinese ? { ...(typeof option === 'string' ? {} : option), value, label: `${chinese} - ${value}` } : option
    })
    const preferred = options.find(option => normalized(valueOf(option)) === '16:9')
      ?? options.find(option => normalized(valueOf(option)) === '2k')
      ?? (isQuality ? options.find(option => normalized(valueOf(option)) === 'medium') : undefined)
    const defaultRemoved = HIDDEN_RATIOS.has(normalized(control.defaultValue))
    const defaultValue = preferred !== undefined ? valueOf(preferred)
      : defaultRemoved && options.length ? valueOf(options[0]) : control.defaultValue
    return { ...control, options, defaultValue } as DynamicModelControl
  }).filter(control => control.options.length > 0 || !controls.find(original => original.key === control.key)?.options.length)
}

/** A canvas-only option. Keep the actual automatic token, including its spelling, for submission. */
export function withImagePortraitOptions(control: DynamicModelControl): DynamicModelControl {
  if ('type' in control && control.type !== 'select') return control
  const auto = control.options.map(valueOf).find(value => /^(auto|adaptive)$/i.test(String(value)))
  if (typeof auto !== 'string') return control
  const declared = new Set(control.options.map(option => {
    const ratio = normalizeAspectRatioToWH(valueOf(option)) ?? normalizeAspectRatioToWH(typeof option === 'string' ? option : option.label)
    return ratio?.replace(/\s/g, '').replace('：', ':')
  }))
  const extra = IMAGE_PORTRAIT_RATIOS.filter(value => !declared.has(value))
    .map(value => ({ value, label: value, automaticRatio: auto }))
  return extra.length ? { ...control, options: [...control.options, ...extra] } as DynamicModelControl : control
}
