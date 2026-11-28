import type { AssetRef } from '../assets/assetTypes'

/** Keep the asset library's newest-first order while filtering to the selected cover media type. */
export function filterPromptCoverAssets(assets: readonly AssetRef[], query: string, kind: 'image' | 'video' = 'image'): AssetRef[] {
  const keyword = query.trim().toLowerCase()
  return assets.filter((asset) => (
    asset.kind === kind && (!keyword || asset.name.toLowerCase().includes(keyword))
  ))
}
