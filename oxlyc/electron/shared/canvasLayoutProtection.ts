import type { GenerationCanvasScope } from './canvasGenerationDelivery'

type LayoutNode = { id: string; locked?: unknown; status?: string; runs?: unknown }
type QueueSnapshot = {
  entries: readonly { batchId: string; nodeId: string; state: string }[]
  batches: Readonly<Record<string, { owner?: GenerationCanvasScope }>>
}

/** Later waves (including paused batches) can still look idle on the canvas. */
export function pendingCanvasLayoutNodeIds(queue: QueueSnapshot, scope: GenerationCanvasScope): Set<string> {
  const ids = new Set<string>()
  for (const entry of queue.entries) {
    if (entry.state !== 'queued' && entry.state !== 'running') continue
    const owner = queue.batches[entry.batchId]?.owner
    if (owner && owner.projectId === scope.projectId && owner.canvasId === scope.canvasId) ids.add(entry.nodeId)
  }
  return ids
}

/** Check before moving a node or any of its enclosing groups. A crew or
 * delivery ID alone is provenance and survives successful completion. */
export function canvasLayoutProtection(node: LayoutNode, pendingNodeIds?: ReadonlySet<string>): 'locked' | 'active' | undefined {
  if (node.locked) return 'locked'
  if (pendingNodeIds?.has(node.id)) return 'active'
  // Legacy snapshots may lack a node status. runs[0] is the newest attempt.
  // Never infer activity from previous attempts or override an explicit outcome.
  const status = node.status ?? (Array.isArray(node.runs) ? node.runs[0]?.status : undefined)
  if (status === 'queued' || status === 'running' || status === 'recoverable') return 'active'
}
