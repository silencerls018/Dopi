import type { DramaAssetCategory } from '../../../electron/shared/drama/model'

export const categoryForAsset: Record<DramaAssetCategory, string> = { character: 'cast', scene: 'scene', prop: 'prop' }

export function isAssetCategory(id?: string) {
  return id === 'cast' || id === 'scene' || id === 'prop'
}

export function assetNameKey(name: string) {
  return name.trim().normalize('NFKC').toLowerCase()
}

/** A category owns the image. Shots are consumers. This comparison only breaks ties for the same name and file. */
export function preferCategory(left: { categoryId?: string; title?: string }, right: { categoryId?: string; title?: string }) {
  if (!left.title || !right.title || assetNameKey(left.title) !== assetNameKey(right.title)) return 0
  return Number(isAssetCategory(right.categoryId)) - Number(isAssetCategory(left.categoryId))
}
