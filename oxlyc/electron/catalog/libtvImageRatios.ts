import { isJsonRecord } from '../jsonUtils'
import { isImagePortraitRatio, isRequestedImageRatio } from '../shared/imagePortraitRatios'

const field = (value: unknown) => isJsonRecord(value) ? value : {}

/** LibTV locks resolution on selected models and exposes GIF-only settings in its still image schema. */
export function libtvImageSizing(schema: unknown, ratio: unknown, format?: unknown) {
  const properties = field(field(schema).properties)
  const output = format ?? field(properties.output_format).default
  const gif = output === 'gif'
  const raw = properties.ratio
  const values = Array.isArray(raw) ? raw : field(raw).enum
  const offers = (value: unknown) => Array.isArray(values) && values.some(item =>
    (isJsonRecord(item) ? item.value : item) === value)
  const native = offers(ratio)
  const passThroughRatio = isRequestedImageRatio(ratio) && (Array.isArray(raw) || isJsonRecord(raw))
  const automatic = ratio === 'auto' || (isImagePortraitRatio(ratio) && !passThroughRatio && !native && offers('auto'))
  return {
    native,
    passThroughRatio,
    lockResolution: !gif && automatic && field(field(properties.resolution).lockedWhen).ratio === 'auto',
    omitFrameSize: !gif && field(field(properties.frame_size).activeWhen).output_format === 'gif',
  }
}

