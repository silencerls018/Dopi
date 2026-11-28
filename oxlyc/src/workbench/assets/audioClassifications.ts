import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { createAsyncResourceCache } from '../common/asyncResourceCache'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { toast } from '../../ui/toast'
import { canvasNodeToAssetRefs, type AssetRef, type AssetAudioTag } from './assetTypes'
import { selectCanvasAssets } from './useAssetPool'

export type AudioTags = Record<string, AssetAudioTag | null>
const cache = createAsyncResourceCache<AudioTags>({})
const changed = 'oxlyc:audio-classifications-changed'
export function audioClassificationKey(asset: Pick<AssetRef, 'renderUrl'>, projectId: string): string {
  const local = parseOxlycLocalAssetUrl(asset.renderUrl)
  return local?.projectId === projectId ? local.relativePath : asset.renderUrl
}
export function applyAudioClassifications(assets: AssetRef[], tags: AudioTags, projectId: string): AssetRef[] {
  return assets.map((asset) => {
    const key = audioClassificationKey(asset, projectId)
    return asset.kind === 'audio' && Object.prototype.hasOwnProperty.call(tags, key) ? { ...asset, audioTag: tags[key] || undefined } : asset
  })
}
export function readCachedAudioClassifications(assets: AssetRef[], projectId: string): AssetRef[] {
  return applyAudioClassifications(assets, cache.read(projectId).data, projectId)
}
export function useAudioClassifications(projectId: string | null): AudioTags {
  const key = projectId || ''
  const subscribe = React.useCallback((listener: () => void) => cache.subscribe(key, listener), [key])
  const read = React.useCallback(() => cache.read(key), [key])
  const state = React.useSyncExternalStore(subscribe, read, read)
  React.useEffect(() => {
    const api = getDesktopBridge()?.assets
    if (!projectId || !api?.audioTagsGet) return
    const refresh = () => { void cache.load(projectId, () => api.audioTagsGet!({ projectId }), true) }
    void cache.load(projectId, () => api.audioTagsGet!({ projectId }))
    const local = (event: Event) => { if ((event as CustomEvent).detail === projectId) refresh() }
    window.addEventListener(changed, local)
    const off = api.onUpdated?.((event) => { if (event.projectId === projectId) refresh() })
    return () => { off?.(); window.removeEventListener(changed, local) }
  }, [projectId])
  return state.data
}
export async function saveAudioClassifications(projectId: string, assets: AssetRef[], tag: AssetAudioTag | null): Promise<void> {
  const updates = Object.fromEntries(assets.filter((asset) => asset.kind === 'audio').map((asset) => [audioClassificationKey(asset, projectId), tag]))
  const api = getDesktopBridge()?.assets?.audioTagsPatch
  if (!api) throw new Error('请重启应用以启用声音分类保存')
  await api({ projectId, updates })
  window.dispatchEvent(new CustomEvent(changed, { detail: projectId }))
}
/** Backfill existing node tags once; durable tags (including explicit clearing) always win. */
export function useMigrateAudioClassifications(): void {
  const { projectId, activeCanvasId, canvases } = useProjectCanvasStore()
  const assets = useGenerationCanvasStore(selectCanvasAssets)
  useAudioClassifications(projectId)
  const others = React.useMemo(() => canvases.filter((entry) => entry.id !== activeCanvasId)
    .flatMap((entry) => entry.snapshot.nodes.flatMap(canvasNodeToAssetRefs)), [canvases, activeCanvasId])
  const serialized = JSON.stringify(Object.fromEntries([...assets, ...others]
    .filter((asset) => asset.kind === 'audio' && asset.audioTag)
    .map((asset) => [audioClassificationKey(asset, projectId), asset.audioTag!])))
  React.useEffect(() => {
    const api = getDesktopBridge()?.assets?.audioTagsPatch
    if (!projectId || !api) return
    const updates = JSON.parse(serialized) as AudioTags
    if (!Object.keys(updates).length) return
    // Coalesce canvas movement; missing-only writes cannot overwrite a user's newer classification.
    const timer = setTimeout(() => { void api({ projectId, updates, onlyMissing: true })
      .then(() => window.dispatchEvent(new CustomEvent(changed, { detail: projectId })))
      .catch(() => toast(uiText('couldNotSaveAudioClassificationCheckTheProject'), 'error')) }, 150)
    return () => clearTimeout(timer)
  }, [projectId, serialized])
}
