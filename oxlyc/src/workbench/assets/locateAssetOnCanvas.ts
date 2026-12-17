import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { isAssetCategory, assetNameKey } from './categorySource'
import { referenceFileKey } from '../../../electron/shared/drama/canvasCardImage'

export type AssetCanvasLocation = { canvasId: string; canvasName: string; nodeId: string }

/** Only main results are eligible to be the source. The live canvas replaces its saved snapshot. */
export function categoryLocations(asset: AssetRef, live: readonly AssetRef[], canvases: readonly ProjectGenerationCanvasEntry[], activeId: string) {
  if (asset.kind !== 'image') return []
  const name = assetNameKey(asset.name)
  const hits: (AssetCanvasLocation & { url: string })[] = []
  const active = canvases.find(canvas => canvas.id === activeId)
  if (active) for (const row of live) {
    if (row.ownerNodeId && row.kind === 'image' && !row.isHistoricalResult && isAssetCategory(row.ownerCategoryId) && assetNameKey(row.name) === name)
      hits.push({ canvasId: active.id, canvasName: active.name, nodeId: row.ownerNodeId, url: row.renderUrl })
  }
  for (const canvas of canvases) {
    if (canvas.id === activeId) continue
    for (const node of canvas.snapshot.nodes) {
      if (node?.result?.type === 'image' && node.result.url && !node.meta?.projectReferenceProxy &&
        isAssetCategory(node.categoryId) && assetNameKey(node.title || '') === name)
        hits.push({ canvasId: canvas.id, canvasName: canvas.name, nodeId: node.id, url: node.result.url })
    }
  }
  return hits
}

export function findAssetCanvasLocation(
  asset: AssetRef,
  canvasAssets: readonly AssetRef[],
  canvases: readonly ProjectGenerationCanvasEntry[],
  activeCanvasId: string,
  copies?: ReadonlyMap<string, string>,
): AssetCanvasLocation | null {
  if (asset.kind === 'image') {
    const key = (url: string) => referenceFileKey('image', copies?.get(url) ?? url)
    const file = key(asset.renderUrl)
    const home = categoryLocations(asset, canvasAssets, canvases, activeCanvasId).find(item => key(item.url) === file)
    if (home) return { canvasId: home.canvasId, canvasName: home.canvasName, nodeId: home.nodeId }
  }
  const currentNodeId = findAssetCanvasNodeId(asset, canvasAssets, copies)
  const current = canvases.find((entry) => entry.id === activeCanvasId)
  if (currentNodeId && current) return { canvasId: current.id, canvasName: current.name, nodeId: currentNodeId }
  // The active snapshot can be stale. Only other canvases are read from snapshots.
  const others = canvases.filter((entry) => entry.id !== activeCanvasId)
  const origin = asset.otherCanvas ? others.find((entry) => asset.id.startsWith(`${entry.id}:`)) : undefined
  for (const entry of origin ? [origin, ...others.filter((candidate) => candidate !== origin)] : others) {
    const nodeId = findAssetCanvasNodeId(asset, entry.snapshot.nodes.flatMap(canvasNodeToAssetRefs), copies)
    if (nodeId) return { canvasId: entry.id, canvasName: entry.name, nodeId }
  }
  return null
}

/** Match live media, not a saved owner id: other canvases can reuse node ids. */
export function findAssetCanvasNodeId(asset: AssetRef, canvasAssets: readonly AssetRef[], copies?: ReadonlyMap<string, string>): string | null {
  const key = (url: string) => referenceFileKey(asset.kind, copies?.get(url) ?? url)
  const file = key(asset.renderUrl)
  const matches = canvasAssets.filter(candidate => candidate.kind === asset.kind && key(candidate.renderUrl) === file)
  const ownerId = asset.origin.source === 'canvas' && !asset.otherCanvas ? asset.origin.nodeId : asset.ownerNodeId
  const category = asset.kind === 'image' && matches.find(item => !item.isHistoricalResult && isAssetCategory(item.ownerCategoryId) &&
    assetNameKey(item.name) === assetNameKey(asset.name))
  const match = category || (!asset.otherCanvas && matches.find((candidate) => candidate.ownerNodeId === ownerId)) || matches[0]
  return match?.origin.source === 'canvas' ? match.origin.nodeId : null
}
