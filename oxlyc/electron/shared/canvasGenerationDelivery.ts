import type { GenerationNodeResult } from './generationResult'
import type { CanvasSnapshot } from '../capabilityCore/canvasGraph'
import { assertShotBlockingDraft } from './shotBlockingDraft'
import { syncShotBlockingMentions } from './shotBlockingMentions'
import { isBoundShotBlockingImage } from './shotBlockingLinks'
import { materializeShotBlockingEdges } from './shotBlockingAssetEdges'
import { shotCueWriteBlockReason } from './shotCueWriteBlockReason'

/** A completed provider task, independent of the agent that requested it. */
export type CanvasGenerationDelivery = {
  id: string
  projectId: string
  canvasId: string
  nodeId: string
  blockingForVideoNodeId?: string
  expectedResultId: string | null
  expectedRunId: string | null
  /** Transient compare-and-set value. The journal stores only the prompt revision. */
  expectedPrompt?: string
  results: GenerationNodeResult[]
}
export type CanvasGenerationReceipt = { nodeIds: string[]; resultIds: string[] }
export type GenerationCanvasScope = Pick<CanvasGenerationDelivery, 'projectId' | 'canvasId'> & {
  /** Desktop activity can precede a node update. Older bridges only report the owner. */
  runId?: string
  mediaKind?: 'image' | 'video' | 'audio' | 'other'
}
export const GENERATION_ACTIVITY_CHANNEL = 'oxlyc:capability:generation-activity'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
export const canvasResultId = (value: unknown): string | null => typeof record(value).id === 'string' ? record(value).id as string : null
export const canvasRunId = (value: unknown): string | null => canvasResultId(Array.isArray(value) ? value[0] : undefined)

/** Check only the target generation. Moving/selecting other nodes must not invalidate a result. */
export function inspectGenerationDelivery(snapshot: CanvasSnapshot, delivery: CanvasGenerationDelivery): CanvasGenerationReceipt | null {
  if ((snapshot.capabilityCanvasId || 'legacy') !== delivery.canvasId) throw new Error('目标画布已切换，生成结果已保存，返回原画布后可恢复交付')
  const node = snapshot.nodes.find(item => item.id === delivery.nodeId)
  if (!node) throw new Error('目标节点已删除，生成结果已保存，未重建或覆盖其他节点')
  if (delivery.blockingForVideoNodeId) assertShotBlockingDraft(snapshot.nodes, delivery.nodeId, delivery.blockingForVideoNodeId)
  if (!delivery.results.length || new Set(delivery.results.map(result => result.id)).size !== delivery.results.length) throw new Error('无效的生成结果交付记录')
  const wanted = new Set(delivery.results.map(result => result.id))
  const found = new Set<string>()
  const nodeIds: string[] = []
  for (const candidate of snapshot.nodes.filter(item => item.id === node.id || item.derivedFrom === node.id)) {
    const entries = [candidate.result, ...(Array.isArray(candidate.history) ? candidate.history : [])]
    if (entries.some(entry => wanted.has(canvasResultId(entry) || ''))) nodeIds.push(candidate.id)
    entries.forEach(entry => { const id = canvasResultId(entry); if (id && wanted.has(id)) found.add(id) })
  }
  // Lost acknowledgements are safe to retry, including after the store split a batch into nodes.
  if (found.size === wanted.size) return { nodeIds, resultIds: [...wanted] }
  if (node.locked) throw new Error('目标节点已锁定，生成结果已保存，解锁后可恢复交付')
  if (delivery.expectedPrompt !== undefined && ((node.prompt ?? '') !== delivery.expectedPrompt ||
      node.meta?.capabilityGenerationId !== delivery.id)) {
    throw new Error('目标节点的提示词或生成任务已变化，已保留本轮素材，未覆盖新内容')
  }
  if ((node.meta?.capabilityGenerationId && node.meta.capabilityGenerationId !== delivery.id)
    || canvasResultId(node.result) !== delivery.expectedResultId
    || canvasRunId(node.runs) !== delivery.expectedRunId) {
    throw new Error('目标节点已有另一轮生成或结果，已保留本轮资产，未覆盖新结果')
  }
  return null
}

/** Disk/custom gateways retain every result in history; the live store also applies its batch layout. */
export function mergeGenerationDelivery(snapshot: CanvasSnapshot, delivery: CanvasGenerationDelivery): CanvasSnapshot {
  if (inspectGenerationDelivery(snapshot, delivery)) return snapshot
  const nodes = snapshot.nodes.map(node => {
    if (node.id !== delivery.nodeId) return node
    const history: GenerationNodeResult[] = []
    const seen = new Set<string>()
    for (const entry of [...delivery.results, node.result, ...(Array.isArray(node.history) ? node.history : [])]) {
      const id = canvasResultId(entry)
      if (id && !seen.has(id)) { seen.add(id); history.push(entry as GenerationNodeResult) }
    }
    const runs = Array.isArray(node.runs) ? node.runs as Array<Record<string, unknown>> : []
    return { ...node, result: delivery.results[0], history, status: 'success', error: undefined, progress: undefined,
      ...(delivery.results[0].type === 'image' && delivery.results[0].width && delivery.results[0].height ? {
        meta: {...node.meta, imageWidth:delivery.results[0].width, imageHeight:delivery.results[0].height,
          imageAspectRatio:delivery.results[0].width / delivery.results[0].height} } : {}),
      ...(runs[0]?.id === delivery.id ? { runs: [{ ...runs[0], status: 'success', resultId: delivery.results[0].id,
        taskId: delivery.results[0].taskId, error: undefined, progress: undefined, completedAt: Date.now(), updatedAt: Date.now() }, ...runs.slice(1)] } : {}) }
  })
  return syncShotBlockingAfterGeneration({ ...snapshot, nodes }, delivery.nodeId)
}

/** A delivered drawing can publish references. A finished video can accept its deferred references. */
export function syncShotBlockingAfterGeneration(snapshot: CanvasSnapshot, nodeId: string): CanvasSnapshot {
  const target = snapshot.nodes.find(node => node.id === nodeId)
  if (!target) return snapshot
  const deliveredDrawing = target.status === 'success' && !!target.result && isBoundShotBlockingImage(target)
  const writableVideo = target.kind === 'video' && !shotCueWriteBlockReason(target) && snapshot.nodes.some(node =>
    isBoundShotBlockingImage(node) && node.meta?.blockingForVideoNodeId === target.id && node.meta.shotBlockingDeferredVideoSync)
  if (!deliveredDrawing && !writableVideo) return snapshot
  return { ...snapshot, ...materializeShotBlockingEdges(syncShotBlockingMentions(snapshot.nodes), snapshot.edges) }
}
