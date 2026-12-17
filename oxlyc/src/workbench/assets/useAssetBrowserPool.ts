import React from 'react'
import { useAssetPool } from './useAssetPool'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'
import { mergeAssetRefs } from './useAllProjectAssets'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { applyAudioClassifications, useAudioClassifications } from './audioClassifications'
import { useDramaVideoReferences } from './useDramaVideoReferences'

/** Library files live outside the normal project file scan. Show released images in the browser only. */
export function unapprovedMedia(assets: readonly AssetRef[], demoted: ReadonlySet<string>) {
  return assets.filter(asset => asset.dramaAsset?.sourceAssetId && demoted.has(asset.dramaAsset.sourceAssetId))
}

export function browserProjectAssets(current: readonly AssetRef[], files: readonly AssetRef[], canvases: readonly ProjectGenerationCanvasEntry[], activeId: string): AssetRef[] {
  const other = canvases.filter((entry) => entry.id !== activeId).flatMap((entry) =>
    entry.snapshot.nodes.flatMap(canvasNodeToAssetRefs).map((asset): AssetRef => ({
      ...asset, id: `${entry.id}:${asset.id}`, otherCanvas: true, canvasId: entry.id,
    })))
  return mergeAssetRefs(current, other, files)
}

/** 当前项目所有场次；活动场次用实时 store，不能使用其过期快照。 */
export function useAssetBrowserPool(projectId: string | null) {
  const pool = useAssetPool(projectId)
  const state = useProjectCanvasStore()
  const tags = useAudioClassifications(projectId)
  const directory = useDramaVideoReferences(projectId)
  const assets = React.useMemo(() => {
    if (!projectId || state.projectId !== projectId) return []
    const demoted = new Set(directory.cards.filter(card => card.finalDemoted).map(card => card.id))
    const files = demoted.size ? [...pool.projectAssets, ...unapprovedMedia(directory.assets, demoted)] : pool.projectAssets
    return applyAudioClassifications(browserProjectAssets(pool.canvasAssets, files, state.canvases, state.activeCanvasId), tags, projectId)
  }, [pool.canvasAssets, pool.projectAssets, projectId, state, tags, directory.cards, directory.assets])
  return { ...pool, assets,
    canvasAssets: projectId && state.projectId === projectId ? applyAudioClassifications(pool.canvasAssets, tags, projectId) : [],
    canvasName: state.canvases.find((entry) => entry.id === state.activeCanvasId)?.name || '',
  }
}
