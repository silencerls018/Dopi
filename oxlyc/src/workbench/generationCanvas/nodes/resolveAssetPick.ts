import type { AssetKind, AssetRef } from '../../assets/assetTypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { listNodeMediaResults, resultIdentity } from '../model/nodeResultLifecycle'
import { asUrl } from '../runner/referenceUrl'

type PickedResult = {
  /** Only a source on the active canvas can become a live edge. */
  sourceNodeId?: string
  ownerResultId?: string
  isHistoricalResult?: boolean
  url: string
  kind: AssetKind
}

type ResolvedPick =
  | { type: 'file'; url: string }
  | { type: 'edge'; sourceNodeId: string }
  | { type: 'invalid'; reason: 'self_reference' | 'source_not_referenceable' }

/** Look up the chosen result again on click. A live edge would silently follow a different version. */
export function resolveAssetPick(
  pick: PickedResult, targetId: string, nodes: readonly GenerationCanvasNode[],
): ResolvedPick {
  const url = pick.url.trim()
  const invalid = { type: 'invalid', reason: 'source_not_referenceable' } as const
  if (!url) return invalid
  if (!pick.sourceNodeId) return { type: 'file', url }
  if (pick.sourceNodeId === targetId) return { type: 'invalid', reason: 'self_reference' }
  const source = nodes.find(node => node.id === pick.sourceNodeId)
  if (!source) return invalid
  // A preview frame alone is not a usable video or sound file.
  const result = listNodeMediaResults(source).find(item =>
    item.type === pick.kind && (!pick.ownerResultId || resultIdentity(item) === pick.ownerResultId)
    && asUrl(item.url) === url)
  if (!result) return invalid
  if (pick.isHistoricalResult || result !== source.result) return { type: 'file', url }
  return { type: 'edge', sourceNodeId: source.id }
}

export function resolveReferenceAsset(asset: AssetRef, targetId: string, nodes: readonly GenerationCanvasNode[]): ResolvedPick {
  const origin = !asset.otherCanvas && asset.origin.source === 'canvas' ? asset.origin : undefined
  return resolveAssetPick({
    sourceNodeId: origin?.nodeId, ownerResultId: origin?.resultId ?? asset.ownerResultId,
    isHistoricalResult: asset.isHistoricalResult, url: asset.renderUrl, kind: asset.kind,
  }, targetId, nodes)
}
