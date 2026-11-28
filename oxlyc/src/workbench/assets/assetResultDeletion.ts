import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import {
  listNodeMediaResults,
  removeNodeResult,
  resultIdentity,
  type NodeResultLifecyclePatch,
} from '../generationCanvas/model/nodeResultLifecycle'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import type { AssetRef } from './assetTypes'

export type AssetResultDeletionMatch = {
  nodeId: string
  resultId: string
  patch: NodeResultLifecyclePatch
}

export type AssetResultDeletionPlan = {
  matches: AssetResultDeletionMatch[]
  fileTarget: { projectId: string; relativePath: string } | null
}

function comparableUrl(value: string | undefined): string {
  return String(value || '').trim().split(/[?#]/, 1)[0]
}

function resultMatchesAsset(result: GenerationNodeResult, asset: AssetRef): boolean {
  const targetUrl = comparableUrl(asset.renderUrl)
  if (!targetUrl) return false
  return [result.url, result.thumbnailUrl].some((url) => comparableUrl(url) === targetUrl)
}

export function buildAssetResultDeletionPlan(
  asset: AssetRef,
  nodes: readonly GenerationCanvasNode[],
): AssetResultDeletionPlan {
  const ownerNodeId = asset.ownerNodeId || (asset.origin.source === 'canvas' ? asset.origin.nodeId : '')
  const hintedResultId = asset.ownerResultId || (asset.origin.source === 'canvas' ? asset.origin.resultId : '')
  const candidateNodes = ownerNodeId ? nodes.filter((node) => node.id === ownerNodeId) : nodes
  const matches: AssetResultDeletionMatch[] = []

  for (const node of candidateNodes) {
    const results = listNodeMediaResults(node)
    const matchedResult =
      (hintedResultId ? results.find((result) => resultIdentity(result) === hintedResultId) : undefined) ??
      results.find((result) => resultMatchesAsset(result, asset))
    if (!matchedResult) continue
    const resultId = resultIdentity(matchedResult)
    const patch = removeNodeResult(node, resultId)
    if (patch) matches.push({ nodeId: node.id, resultId, patch })
  }

  const address = parseOxlycLocalAssetUrl(asset.renderUrl)
  const fileTarget = asset.origin.source === 'project' && address?.projectId !== asset.origin.projectId
    ? { projectId: asset.origin.projectId, relativePath: asset.origin.relativePath }
    : address
  return { matches, fileTarget }
}

export function applyAssetResultDeletion(
  nodes: readonly GenerationCanvasNode[],
  plan: AssetResultDeletionPlan,
): GenerationCanvasNode[] {
  const patchByNodeId = new Map(plan.matches.map((match) => [match.nodeId, match.patch]))
  return nodes.map((node) => {
    const patch = patchByNodeId.get(node.id)
    return patch ? { ...node, ...patch } : node
  })
}

/** Inspect live media fields; generation run logs are provenance, not active references. */
export function hasAssetFileReference(
  nodes: readonly GenerationCanvasNode[],
  target: NonNullable<AssetResultDeletionPlan['fileTarget']>,
): boolean {
  const refersToFile = (value: unknown): boolean => {
    if (typeof value === 'string') {
      const file = parseOxlycLocalAssetUrl(value)
      return file?.projectId === target.projectId && file.relativePath === target.relativePath
    }
    if (Array.isArray(value)) return value.some(refersToFile)
    return Boolean(value && typeof value === 'object' && Object.values(value).some(refersToFile))
  }
  return nodes.some(node => refersToFile([node.result, node.history, node.references, node.meta, node.contentJson]))
}
