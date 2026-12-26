/** Extra image presets. Provider enums stay unchanged unless the model declares the ratio. */
export const IMAGE_PORTRAIT_RATIOS = ['1:2', '6:11', '9:21'] as const
export type ImagePortraitRatio = typeof IMAGE_PORTRAIT_RATIOS[number]

export function isImagePortraitRatio(value: unknown): value is ImagePortraitRatio {
  return IMAGE_PORTRAIT_RATIOS.some(ratio => value === ratio)
}
