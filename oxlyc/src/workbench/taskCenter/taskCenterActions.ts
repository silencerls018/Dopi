import { confirmAndRunPlan } from '../generationCanvas/components/batchPlanPreview'
import { confirmRefundRetry } from '../generationCanvas/components/confirmRefundRetry'
import { creditRefundNotice } from '../observability/creditRefundNotice'
import { requestComfyuiCancel } from '../generationCanvas/runner/comfyuiTaskControl'
import { buildDependencyWaves } from '../generationCanvas/runner/dependencyWaves'
import { isOriginActive, originDocument, type GenerationOrigin } from '../generationCanvas/runner/generationOwner'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { confirmAndRunNode } from '../generationCanvas/runner/generationRunController'
import { resolveRunningCancelKind } from './taskCenterEntries'

function taskTarget(entryId: string) {
  const queue = useGenerationQueueStore.getState()
  const entry = queue.entries.find(item => item.id === entryId)
  const owner = entry && queue.batches[entry.batchId]?.owner
  if (!entry || !owner) return
  const origin: GenerationOrigin = { ...owner, sceneName: owner.sceneName, nodeTitle: '' }
  const node = originDocument(origin)?.nodes.find(item => item.id === entry.nodeId)
  if (!node || (entry.state !== 'queued' && (!entry.runId || entry.runId !== node.runs?.[0]?.id))) return
  return { entry, origin: { ...origin, nodeTitle: node.title }, node }
}

export function revealTaskNode(entryId: string, reveal?: (nodeId: string) => void) {
  const target = taskTarget(entryId)
  if (target && isOriginActive(target.origin)) reveal?.(target.node.id)
}

export function interruptTask(entryId: string) {
  const target = taskTarget(entryId)
  if (target?.entry.state === 'running' && resolveRunningCancelKind(target.node) === 'interrupt')
    requestComfyuiCancel(target.node, target.origin)
}

function failedTarget(entryId: string) {
  const target = taskTarget(entryId)
  return target?.entry.state === 'error' && target.node.status === 'error' && target.entry.runId ? target : undefined
}

export async function retryTask(entryId: string) {
  const target = failedTarget(entryId)
  if (!target) return
  if (creditRefundNotice(target.entry.error || target.node.error) && !(await confirmRefundRetry())) return
  if (failedTarget(entryId)) await confirmAndRunNode(target.node.id, { origin: target.origin, expectedRunId: target.entry.runId })
}

export async function retryFailedTasks(entryIds: string[]) {
  const byCanvas = new Map<string, { origin: GenerationOrigin; expectedRuns: Map<string, string> }>()
  let hasRefund = false
  for (const id of entryIds) {
    const target = failedTarget(id)
    if (!target?.entry.runId) continue
    if (creditRefundNotice(target.entry.error || target.node.error)) hasRefund = true
    const key = JSON.stringify([target.origin.projectId, target.origin.canvasId])
    const group = byCanvas.get(key) ?? { origin: target.origin, expectedRuns: new Map<string, string>() }
    group.expectedRuns.set(target.node.id, target.entry.runId)
    byCanvas.set(key, group)
  }
  if (hasRefund && !(await confirmRefundRetry())) return
  for (const { origin, expectedRuns } of byCanvas.values()) {
    const doc = originDocument(origin)
    if (doc) await confirmAndRunPlan(buildDependencyWaves([...expectedRuns.keys()], doc), { origin, expectedRuns })
  }
}
