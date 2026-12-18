import React from 'react'
import { useAssetPool } from './useAssetPool'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'
import { mergeAssetRefs } from './useAllProjectAssets'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { applyAudioClassifications, useAudioClassifications } from './audioClassifications'
import { useDramaVideoReferences } from './useDramaVideoReferences'
import type { RemovedDramaAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'

export function retainedMedia(projectId: string, removed: readonly RemovedDramaAsset[]): AssetRef[] {
  return removed.flatMap(row => row.urls.flatMap((url, i): AssetRef[] => {
    const local = parseOxlycLocalAssetUrl(url)
    if (!local || local.projectId !== projectId) return []
    return [{ id: 'retained:' + row.id + ':' + i, name: row.name, semanticTag: row.category, kind: 'image', renderUrl: url,
      source: 'project', origin: { source: 'project', projectId, relativePath: local.relativePath } }]
  }))
}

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
  const retained = React.useMemo(() => projectId ? retainedMedia(projectId, directory.removed) : [], [projectId, directory.removed])
  const assets = React.useMemo(() => {
    if (!projectId || state.projectId !== projectId) return []
    const demoted = new Set(directory.cards.filter(card => card.finalDemoted).map(card => card.id))
    const files = demoted.size || retained.length ? [...pool.projectAssets, ...unapprovedMedia(directory.assets, demoted), ...retained] : pool.projectAssets
    return applyAudioClassifications(browserProjectAssets(pool.canvasAssets, files, state.canvases, state.activeCanvasId), tags, projectId)
  }, [pool.canvasAssets, pool.projectAssets, projectId, state, tags, directory.cards, directory.assets, retained])
  return { ...pool, assets,
    canvasAssets: projectId && state.projectId === projectId ? applyAudioClassifications(pool.canvasAssets, tags, projectId) : [],
    canvasName: state.canvases.find((entry) => entry.id === state.activeCanvasId)?.name || '',
  }
}
