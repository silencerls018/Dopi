import { uiText } from '../../../../../electron/i18n/uiText'
import { canvasNodeToAssetRefs, type AssetKind, type AssetRef } from '../../../assets/assetTypes'
import { listNodeMediaResults, resultIdentity } from '../../model/nodeResultLifecycle'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { ProjectGenerationCanvasEntry } from '../../../project/projectRecordSchema'
import type { OrbView } from './orbPreferences'

const IMPORT_SOURCES = new Set(['upload', 'clipboard-url', 'drop', 'asset-upload', 'local-drop', 'asset-browser-upload', 'workspace-file', 'project-asset', 'asset-library', 'browser-asset'])
export type OrbMediaFilter = 'all' | AssetKind
export const ORB_MEDIA_FILTERS = [
  { key: 'all', get label() { return uiText('all') } }, { key: 'image', get label() { return uiText('image') } },
  { key: 'video', get label() { return uiText('video') } }, { key: 'audio', get label() { return uiText('audio3') } },
] as const
export function filterOrbAssets(assets: AssetRef[], filter: OrbMediaFilter): AssetRef[] {
  return filter === 'all' ? assets : assets.filter((asset) => asset.kind === filter)
}
export function collectOrbAssets(nodes: GenerationCanvasNode[], canvases: ProjectGenerationCanvasEntry[], activeId: string, view: Exclude<OrbView, 'all'>): AssetRef[] {
  const entries = [{ id: activeId, nodes }, ...canvases.filter((c) => c.id !== activeId).map((c) => ({ id: c.id, nodes: c.snapshot.nodes }))]
  const assets = entries.flatMap((entry) => entry.nodes.flatMap((node) => {
    const generated = new Set(listNodeMediaResults(node).filter((result) => {
      if (result.provenance || result.taskId || result.model || node.runs?.some((run) => run.resultId === result.id && run.status === 'success')) return true
      return !IMPORT_SOURCES.has(String(node.meta?.source || '')) && node.kind !== 'asset' && result.taskKind !== 'asset'
    }).map(resultIdentity))
    return canvasNodeToAssetRefs(node).filter((asset) => view === 'assets' || generated.has(asset.ownerResultId || '')).map((asset) => ({ ...asset,
      id: `${entry.id}:${asset.id}`, canvasId: entry.id, otherCanvas: entry.id !== activeId,
    }))
  }))
  const seen = new Set<string>()
  return assets.filter((asset) => {
    if (seen.has(asset.renderUrl)) return false
    seen.add(asset.renderUrl); return true
  }).sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0) || a.id.localeCompare(b.id))
}

export function groupOrbAssets(assets: AssetRef[], view: Exclude<OrbView, 'all'>) {
  if (view === 'assets') {
    const hasTags = assets.some((asset) => asset.semanticTag)
    const groups = [['character', '人物'], ['scene', '场景'], ['prop', '道具'], ['unclassified', hasTags ? '未分类' : '']]
    return groups.map(([key, label]) => ({ key, label, assets: assets.filter((asset) => (asset.semanticTag || 'unclassified') === key) }))
  }
  return ORB_MEDIA_FILTERS.filter((filter) => filter.key !== 'all').map(({ key, label }) => ({ key, label, assets: assets.filter((asset) => asset.kind === key) }))
}
