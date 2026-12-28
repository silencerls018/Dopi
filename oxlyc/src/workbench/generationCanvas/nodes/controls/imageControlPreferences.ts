import type { DynamicModelControl } from './parameterControlModel'
import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'
import { isRunningHubSeedreamEndpoint } from '../../../../../electron/catalog/runninghubImages'
import { rhRecord, type RunningHubSchema } from '../../../../../electron/catalog/runninghubSchema'
import {
  IMAGE_PORTRAIT_RATIOS, isRequestedImageRatio, parseImagePixelSize, portraitPixelSize, REQUESTED_IMAGE_RATIOS,
} from '../../../../../electron/shared/imagePortraitRatios'
import { normalizeAspectRatioToWH } from '../aspectRatio'

const HIDDEN_RATIOS = new Set(['2:1', '3:1', '1:3', '4:5', '5:4'])
const QUALITY_LABELS: Record<string, string> = { auto: '自动', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', standard: '标准', hd: '高清' }
const valueOf = (option: DynamicModelControl['options'][number]) => typeof option === 'string' ? option : option.value
const normalized = (value: unknown) => String(value).replace(/\s/g, '').toLowerCase()

/** Endpoints with no original ratio picker. Only manual choices override the default output size. */
export function imageDimensionControls(
  controls: ModelParameterControl[], archetypeId: string, modeId: string, optionMeta: unknown, meta: Record<string, unknown>,
): ModelParameterControl[] {
  if (archetypeId !== 'rh-seedream-4.5' && archetypeId !== 'modelscope-image-edit') {
    if (!archetypeId.startsWith('runninghub-schema:')) return controls
    const schema = rhRecord(optionMeta).runninghubSchema as RunningHubSchema | undefined
    const endpoint = schema?.endpoints.find(item => item.mode.id === modeId)?.endpoint
    if (!isRunningHubSeedreamEndpoint(endpoint)) return controls
  }
  if (controls.some(item => ['aspect_ratio', 'ratio', 'aspectRatio', 'size'].includes(item.key))) return controls
  const visible = isRequestedImageRatio(meta.aspect_ratio)
    ? controls.filter(item => item.key !== 'width' && item.key !== 'height') : controls
  return [{ key: 'aspect_ratio', label: '比例', type: 'select', optional: true, options: [] }, ...visible]
}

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

/** A single size selector can encode both dimensions. Keep its wire values in pixels. */
function withPixelChoices(control: DynamicModelControl): DynamicModelControl | undefined {
  if (!/^(?:size|image_size|imageSize|native_size)$/.test(control.key)) return
  const sizes = control.options.map(item => parseImagePixelSize(valueOf(item)))
  const base = parseImagePixelSize(control.defaultValue) ?? sizes.find(Boolean)
  if (!base || !sizes.some(Boolean) || sizes.some((size, i) =>
    !size && !/^(auto|adaptive)?$/i.test(String(valueOf(control.options[i]))))) return
  const options = control.options.map((item, i) => {
    const ratio = sizes[i]?.ratio
    if (!isRequestedImageRatio(ratio)) return item
    return typeof item === 'string' ? { value: item, label: ratio } : { ...item, label: ratio }
  })
  for (const ratio of REQUESTED_IMAGE_RATIOS) {
    if (!sizes.some(size => size?.ratio === ratio)) {
      const preset = { value: portraitPixelSize(ratio, base.pixels, base.separator), label: ratio, requestedOnly: true }
      options.push(preset)
    }
  }
  return { ...control, options, imageRatio: true } as DynamicModelControl
}

/** Some registries describe an editable ratio or size as a string. Keep manual entry available. */
function editableSize(control: DynamicModelControl, isRatio: boolean): DynamicModelControl {
  if (!('type' in control) || control.type !== 'text' || control.key.startsWith('native_')) return control
  const value = String(control.defaultValue ?? '')
  const size = /^(?:size|image_size|imageSize)$/.test(control.key)
  if (!isRatio && !(size && (parseImagePixelSize(value) || normalizeAspectRatioToWH(value)))) return control
  if (!value && !control.optional) return control
  const options = value ? [{ value, label: value }] : []
  return { ...control, type: 'select', options, allowCustom: true, imageRatio: true }
}

/** Prefer native choices. Only the legacy 6:11 preset needs an automatic fallback. */
export function withImagePortraitOptions(source: DynamicModelControl, isRatio: boolean): DynamicModelControl {
  let control = editableSize(source, isRatio)
  if ('type' in control && control.type !== 'select') return control
  const pixelChoices = withPixelChoices(control)
  if (pixelChoices) return pixelChoices
  // A custom API can name its field freely. Infer a ratio menu only from actual W:H values.
  if (!isRatio && !control.imageRatio) {
    const choices = control.options.map(option => String(valueOf(option)).trim())
    if (!choices.some(value => /^\d+[:：]\d+$/.test(value)) ||
      !choices.every(value => /^(?:\d+[:：]\d+|auto|adaptive)?$/i.test(value))) return control
    control = { ...control, imageRatio: true }
  }
  const auto = isRatio && control === source
    ? control.options.map(valueOf).find(value => /^(auto|adaptive)$/i.test(String(value))) : undefined
  const declared = new Set(control.options.map(option => {
    const ratio = normalizeAspectRatioToWH(valueOf(option)) ?? normalizeAspectRatioToWH(typeof option === 'string' ? option : option.label)
    return ratio?.replace(/\s/g, '').replace('：', ':')
  }))
  const extra = IMAGE_PORTRAIT_RATIOS
    .filter(value => !declared.has(value) && (isRequestedImageRatio(value) || typeof auto === 'string'))
    .map(value => isRequestedImageRatio(value) ? { value, label: value, requestedOnly: true } : { value, label: value, automaticRatio: auto })
  return { ...control, imageRatio: true, options: [...control.options, ...extra] } as DynamicModelControl
}
