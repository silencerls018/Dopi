import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'

export type AssetCanvasLocation = { canvasId: string; canvasName: string; nodeId: string }

export function findAssetCanvasLocation(
  asset: AssetRef,
  canvasAssets: readonly AssetRef[],
  canvases: readonly ProjectGenerationCanvasEntry[],
  activeCanvasId: string,
): AssetCanvasLocation | null {
  const currentNodeId = findAssetCanvasNodeId(asset, canvasAssets)
  const current = canvases.find((entry) => entry.id === activeCanvasId)
  if (currentNodeId && current) return { canvasId: current.id, canvasName: current.name, nodeId: currentNodeId }
  // The active snapshot can be stale. Only other canvases are read from snapshots.
  const others = canvases.filter((entry) => entry.id !== activeCanvasId)
  const origin = asset.otherCanvas ? others.find((entry) => asset.id.startsWith(`${entry.id}:`)) : undefined
  for (const entry of origin ? [origin, ...others.filter((candidate) => candidate !== origin)] : others) {
    const nodeId = findAssetCanvasNodeId(asset, entry.snapshot.nodes.flatMap(canvasNodeToAssetRefs))
    if (nodeId) return { canvasId: entry.id, canvasName: entry.name, nodeId }
  }
  return null
}

/** Match live media, not a saved owner id: other canvases can reuse node ids. */
export function findAssetCanvasNodeId(asset: AssetRef, canvasAssets: readonly AssetRef[]): string | null {
  const matches = canvasAssets.filter((candidate) => candidate.kind === asset.kind && candidate.renderUrl === asset.renderUrl)
  const ownerId = asset.origin.source === 'canvas' && !asset.otherCanvas ? asset.origin.nodeId : asset.ownerNodeId
  const match = (!asset.otherCanvas && matches.find((candidate) => candidate.ownerNodeId === ownerId)) || matches[0]
  return match?.origin.source === 'canvas' ? match.origin.nodeId : null
}
