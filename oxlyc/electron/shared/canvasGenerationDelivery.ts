import type { GenerationNodeResult } from './generationResult'
import type { CanvasSnapshot } from '../capabilityCore/canvasGraph'

/** A completed provider task, independent of the agent that requested it. */
export type CanvasGenerationDelivery = {
  id: string
  projectId: string
  canvasId: string
  nodeId: string
  expectedResultId: string | null
  expectedRunId: string | null
  results: GenerationNodeResult[]
}
export type CanvasGenerationReceipt = { nodeIds: string[]; resultIds: string[] }
export type GenerationCanvasScope = Pick<CanvasGenerationDelivery, 'projectId' | 'canvasId'>
export const GENERATION_ACTIVITY_CHANNEL = 'oxlyc:capability:generation-activity'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
export const canvasResultId = (value: unknown): string | null => typeof record(value).id === 'string' ? record(value).id as string : null
export const canvasRunId = (value: unknown): string | null => canvasResultId(Array.isArray(value) ? value[0] : undefined)

/** Check only the target generation. Moving/selecting other nodes must not invalidate a result. */
export function inspectGenerationDelivery(snapshot: CanvasSnapshot, delivery: CanvasGenerationDelivery): CanvasGenerationReceipt | null {
  if ((snapshot.capabilityCanvasId || 'legacy') !== delivery.canvasId) throw new Error('目标画布已切换，生成结果已保存，返回原画布后可恢复交付')
  const node = snapshot.nodes.find(item => item.id === delivery.nodeId)
  if (!node) throw new Error('目标节点已删除，生成结果已保存，未重建或覆盖其他节点')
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
  return { ...snapshot, nodes: snapshot.nodes.map(node => {
    if (node.id !== delivery.nodeId) return node
    const history: GenerationNodeResult[] = []
    const seen = new Set<string>()
    for (const entry of [...delivery.results, node.result, ...(Array.isArray(node.history) ? node.history : [])]) {
      const id = canvasResultId(entry)
      if (id && !seen.has(id)) { seen.add(id); history.push(entry as GenerationNodeResult) }
    }
    const runs = Array.isArray(node.runs) ? node.runs as Array<Record<string, unknown>> : []
    return { ...node, result: delivery.results[0], history, status: 'success', error: undefined, progress: undefined,
      ...(runs[0]?.id === delivery.id ? { runs: [{ ...runs[0], status: 'success', resultId: delivery.results[0].id,
        taskId: delivery.results[0].taskId, error: undefined, progress: undefined, completedAt: Date.now(), updatedAt: Date.now() }, ...runs.slice(1)] } : {}) }
  }) }
}
