import type { AssetAudioTag, AssetKind, AssetRef, AssetSemanticTag } from './assetTypes'

export type AssetBrowserTab = 'all' | 'project' | 'image' | 'video' | 'character' | 'scene' | 'prop' | 'audio' | 'music' | 'voice' | 'sound' | 'otherImage' | 'otherAudio'

export const ASSET_BROWSER_ROOT_TABS: readonly AssetBrowserTab[] = ['all', 'image', 'video', 'audio']

export function assetBrowserChildTabs(tab: AssetBrowserTab): readonly AssetBrowserTab[] {
  if (tab === 'all' || tab === 'project') return ['project']
  if (['image', 'character', 'scene', 'prop', 'otherImage'].includes(tab)) return ['character', 'scene', 'prop', 'otherImage']
  if (['audio', 'music', 'voice', 'sound', 'otherAudio'].includes(tab)) return ['music', 'voice', 'sound', 'otherAudio']
  return []
}

export function assetBrowserRootTab(tab: AssetBrowserTab): AssetBrowserTab {
  if (tab === 'project') return 'all'
  if (['music', 'voice', 'sound', 'otherAudio'].includes(tab)) return 'audio'
  if (['character', 'scene', 'prop', 'otherImage'].includes(tab)) return 'image'
  return tab
}

export function acceptedKindsForBrowserTab(tab: AssetBrowserTab): readonly AssetKind[] {
  if (assetBrowserRootTab(tab) === 'image') return ['image']
  if (tab === 'video') return ['video']
  if (assetBrowserRootTab(tab) === 'audio') return ['audio']
  return ['image', 'video', 'audio']
}

function timeValue(asset: AssetRef): number {
  const updated = asset.updatedAt ? Date.parse(asset.updatedAt) : 0
  if (Number.isFinite(updated) && updated > 0) return updated
  const created = asset.createdAt ? Date.parse(asset.createdAt) : 0
  return Number.isFinite(created) ? created : 0
}

export function filterAndSortBrowserAssets(
  assets: readonly AssetRef[],
  input: { tab: AssetBrowserTab; query: string; accept?: readonly AssetKind[] },
): AssetRef[] {
  const accepted = input.accept?.length ? new Set(input.accept) : null
  const query = input.query.trim().toLocaleLowerCase()
  const semanticTag = (input.tab === 'character' || input.tab === 'scene' || input.tab === 'prop')
    ? input.tab as AssetSemanticTag
    : null
  const audioTag = input.tab === 'music' || input.tab === 'voice' || input.tab === 'sound' ? input.tab as AssetAudioTag : null
  return assets
    .filter((asset) => {
      if (accepted && !accepted.has(asset.kind)) return false
      if (query && !asset.name.toLocaleLowerCase().includes(query) && !asset.dramaAsset?.aliases.some(alias => alias.toLocaleLowerCase().includes(query))) return false
      if (semanticTag) return asset.kind === 'image' && asset.semanticTag === semanticTag
      if (audioTag) return asset.kind === 'audio' && asset.audioTag === audioTag
      if (input.tab === 'otherImage') return asset.kind === 'image' && !asset.semanticTag
      if (input.tab === 'otherAudio') return asset.kind === 'audio' && !asset.audioTag
      if (input.tab === 'image' || input.tab === 'video' || input.tab === 'audio') return asset.kind === input.tab
      return true
    })
    .sort((left, right) => timeValue(right) - timeValue(left) || left.name.localeCompare(right.name, 'zh-CN'))
}
