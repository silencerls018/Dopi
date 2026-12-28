import { isImageTask } from '../shared/canvasImageReceipt'
import { parseAspectRatioValue } from '../shared/canvasMediaGeometry'
import { isRequestedImageRatio, parseImagePixelSize, portraitPixelSize } from '../shared/imagePortraitRatios'

type SelectControl = { key: string; type: string; options: { value: unknown }[]; defaultValue?: unknown }

/** Only bypass the preset list on an existing image ratio field. All other constraints still apply. */
export function isRequestedRatioControl(kind: string, control: SelectControl, value: unknown): boolean {
  if (kind !== 'image' || control.type !== 'select') return false
  const { key, options } = control
  if (isRequestedImageRatio(value)) {
    if (['aspect_ratio', 'aspectRatio', 'ratio', 'aspect'].includes(key)) return true
    return options.some(o => parseAspectRatioValue(o.value)) &&
      options.every(o => parseAspectRatioValue(o.value) || /^(auto|adaptive)?$/i.test(String(o.value)))
  }
  if (!['size', 'image_size', 'imageSize'].includes(key)) return false
  const ratio = parseImagePixelSize(value)?.ratio
  const base = parseImagePixelSize(control.defaultValue) ?? options.map(o => parseImagePixelSize(o.value)).find(Boolean)
  return isRequestedImageRatio(ratio) && !!base && value === portraitPixelSize(ratio, base.pixels, base.separator)
}

const keys = ['aspect_ratio', 'aspectRatio', 'ratio', 'aspect', 'size', 'image_size', 'imageSize']
type Params = Record<string, unknown>

export function requestedImageRatio(kind: string | undefined, extras: Params | undefined) {
  if (!extras || !isImageTask(kind)) return undefined
  for (const key of keys) {
    const value = extras[key]
    if (isRequestedImageRatio(value)) return value
  }
  return undefined
}

/** Headless callers can supply aspect_ratio even when the provider's preset uses size or aspectRatio. */
export function applyImageRatioDefaults(kind: string, extras: Params | undefined, defaults: Params | undefined) {
  const ratio = requestedImageRatio(kind, extras)
  if (!ratio || !defaults) return extras
  const result = { ...extras }
  for (const key of keys) {
    const preset = defaults[key]
    if (preset === undefined || (result[key] !== undefined && result[key] !== ratio)) continue
    const size = parseImagePixelSize(preset)
    if (size) result[key] = portraitPixelSize(ratio, size.pixels, size.separator)
    else if (parseAspectRatioValue(preset) || preset === 'auto' || preset === 'adaptive') result[key] = ratio
  }
  return result
}
