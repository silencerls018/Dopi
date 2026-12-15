import type { AssetLibraryDragPayload } from './assetLibraryDrag'
import type { AssetRef } from './assetTypes'

export type AssetLibraryUsageContext = 'canvas' | 'timeline'
export type AssetLibrarySourceFilter = 'all' | 'project' | 'smart'
export type AssetLibraryItemAction = 'preview' | 'select' | 'append'

export function resolveAssetLibraryItemAction(
  usage: AssetLibraryUsageContext,
  source: Exclude<AssetLibrarySourceFilter, 'smart'>,
): AssetLibraryItemAction {
  if (usage === 'timeline') return 'append'
  return source === 'project' ? 'select' : 'preview'
}

export function canManageAssetFolders(usage: AssetLibraryUsageContext): boolean {
  return usage === 'canvas'
}

export function shouldRunAssetItemAction(action: AssetLibraryItemAction, clickCount: number): boolean {
  return action !== 'append' || clickCount <= 1
}

export function isAssetGridActivationKey(key: string): boolean {
  return key === 'Enter' || key === ' '
}

export function sourceFiltersForUsage(usage: AssetLibraryUsageContext): AssetLibrarySourceFilter[] {
  return usage === 'timeline' ? ['all', 'project'] : ['all', 'project', 'smart']
}

export function assetToDragPayload(
  asset: AssetRef,
  dragAnchor?: AssetLibraryDragPayload['dragAnchor'],
): AssetLibraryDragPayload {
  return {
    kind: asset.kind,
    name: asset.name,
    renderUrl: asset.renderUrl,
    origin: asset.origin,
    ...(asset.semanticTag ? { semanticTag: asset.semanticTag } : {}),
    ...(asset.audioTag ? { audioTag: asset.audioTag } : {}),
    ...(dragAnchor ? { dragAnchor } : {}),
  }
}
