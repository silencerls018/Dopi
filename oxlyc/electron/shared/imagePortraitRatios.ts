/** Send these image ratios explicitly, even when absent from a provider's presets. */
export const REQUESTED_IMAGE_RATIOS = ['1:2', '9:21'] as const
export type RequestedImageRatio = typeof REQUESTED_IMAGE_RATIOS[number]

export function isRequestedImageRatio(value: unknown): value is RequestedImageRatio {
  return REQUESTED_IMAGE_RATIOS.some(ratio => value === ratio)
}

/** Keep the existing adaptive-only fallback for 6:11 and the menu order. */
export const IMAGE_PORTRAIT_RATIOS = [REQUESTED_IMAGE_RATIOS[0], '6:11', REQUESTED_IMAGE_RATIOS[1]] as const
export type ImagePortraitRatio = typeof IMAGE_PORTRAIT_RATIOS[number]

export function isImagePortraitRatio(value: unknown): value is ImagePortraitRatio {
  return IMAGE_PORTRAIT_RATIOS.some(ratio => value === ratio)
}

/** Pixel-only size menus have no resolution tier. Stay near their default area, aligned to 16 px. */
export function portraitPixelSize(ratio: RequestedImageRatio, pixels: number, separator = 'x', round = Math.round): string {
  const [w, h] = ratio === '1:2' ? [1, 2] : [3, 7]
  const unit = Math.max(1, round(Math.sqrt(pixels / (w * h)) / 16)) * 16
  return `${w * unit}${separator}${h * unit}`
}

export function parseImagePixelSize(value: unknown) {
  const match = typeof value === 'string' && /^(\d{2,5})([xX*×])(\d{2,5})$/.exec(value)
  if (!match || !Number(match[1]) || !Number(match[3])) return null
  const width = Number(match[1])
  const height = Number(match[3])
  let a = width, b = height
  while (b) [a, b] = [b, a % b]
  const reduced = `${width / a}:${height / a}`
  return { pixels: width * height, separator: match[2], ratio: reduced === '3:7' ? '9:21' : reduced }
}
