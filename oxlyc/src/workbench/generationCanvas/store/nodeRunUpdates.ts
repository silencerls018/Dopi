import type { GenerationCanvasNode, GenerationCanvasEdge, GenerationNodeResult, GenerationNodeStatus } from '../model/generationCanvasTypes'
import { createProgress, getResultTaskKind, mergeRunRecord, type NodeProgressInput } from './runRecordHelpers'
import { materializeDirectorReferenceMentions } from '../model/directorReferenceMentions'
import { withCategoryDefaultVisualTag } from '../model/nodeClassification'
import { mergeGenerationResultHistory } from '../model/generationResultHistory'

export function detachBatchResults(result: GenerationNodeResult): {
  primary: GenerationNodeResult
  batch: GenerationNodeResult[]
} {
  const { batchResults, ...primary } = result
  const clean = (candidate: GenerationNodeResult): GenerationNodeResult => {
    const { batchResults: _nestedBatch, ...rest } = candidate
    return rest
  }
  return { primary, batch: [primary, ...(batchResults || []).map(clean)] }
}

export function updateRunStatus(node: GenerationCanvasNode, status: GenerationNodeStatus, error?: string): void {
  const nextError = status === 'error' ? error || node.error || 'Generation failed' : status === 'recoverable' ? error : undefined
  const latestRun = node.runs?.[0]
  const runs = latestRun && latestRun.status !== 'success' && latestRun.status !== 'error' && latestRun.status !== 'cancelled'
    ? [mergeRunRecord(latestRun, { status: status === 'idle' ? 'cancelled' : status, error: nextError }), ...(node.runs || []).slice(1)]
    : node.runs

  node.status = status
  node.error = nextError
  node.progress = status === 'queued' || status === 'running' ? node.progress : undefined
  node.runs = runs
}

export function updateRunProgress(node: GenerationCanvasNode, progress: NodeProgressInput): boolean {
  const nextProgress = createProgress(progress, node.runs?.[0]?.id)
  const previousProgress = node.progress
  const nextStatus = node.status === 'queued' ? 'running' : node.status || 'running'
  // Keep recovery checkpoints durable, but a new percentage/message is not
  // a document edit and must not serialize the whole project every poll.
  const needsCheckpoint = nextStatus !== node.status || node.error !== undefined ||
    nextProgress.runId !== previousProgress?.runId ||
    nextProgress.taskId !== previousProgress?.taskId ||
    nextProgress.taskKind !== previousProgress?.taskKind
  const runs = node.runs?.length
    ? [
        mergeRunRecord(node.runs[0], {
          status: node.runs[0].status === 'queued' ? 'running' : node.runs[0].status,
          progress: nextProgress,
          taskId: nextProgress.taskId ?? node.runs[0].taskId,
          query: nextProgress.query ?? node.runs[0].query,
          taskKind: nextProgress.taskKind ?? node.runs[0].taskKind,
        }, nextProgress.updatedAt),
        ...node.runs.slice(1),
      ]
    : node.runs
  node.status = nextStatus
  node.error = undefined
  node.progress = nextProgress
  node.runs = runs
  return needsCheckpoint
}

export function completeNodeRun(node: GenerationCanvasNode, result: GenerationNodeResult, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]): void {
  const { primary, batch } = detachBatchResults(result)
  const previousResult = node.result
  const latestRun = node.runs?.[0]
  const completedAt = primary.createdAt || Date.now()
  const runs = latestRun
    ? [
        mergeRunRecord(latestRun, {
          status: 'success',
          taskId: primary.taskId ?? latestRun.taskId,
          taskKind: getResultTaskKind(primary) ?? latestRun.taskKind,
          assetId: primary.assetId ?? latestRun.assetId,
          assetRefId: primary.assetRefId ?? latestRun.assetRefId,
          resultId: primary.id,
          raw: primary.raw ?? latestRun.raw,
          completedAt,
          durationSeconds: primary.durationSeconds ?? latestRun.durationSeconds,
          progress: undefined,
          error: undefined,
        }, completedAt),
        ...(node.runs || []).slice(1),
      ]
    : node.runs
  node.result = primary
  if (primary.type === 'image') node.meta = withCategoryDefaultVisualTag(node.meta, node.categoryId)
  node.history = [...batch].reverse().reduce(
    (history, candidate) => mergeGenerationResultHistory(candidate, undefined, history),
    mergeGenerationResultHistory(undefined, previousResult, node.history),
  )
  node.status = 'success'
  node.error = undefined
  node.progress = undefined
  node.runs = runs
  // Director prompts can arrive before their reference images finish.
  // As soon as an image gets a URL, turn its exact connected logical tag
  // into the same real @ mention chip used by manual selection.
  for (const target of nodes) {
    const materialized = materializeDirectorReferenceMentions(target, nodes, edges)
    if (target.meta?.crewSourcePrompt === target.prompt && target.prompt !== materialized.prompt) target.meta = { ...target.meta, crewSourcePrompt: materialized.prompt }
    if (target.prompt !== materialized.prompt) target.prompt = materialized.prompt
    if (Array.isArray(target.meta?.directorReferenceTags)
      && JSON.stringify(target.meta?.directorReferenceBindings ?? []) !== JSON.stringify(materialized.bindings)) {
      target.meta = { ...(target.meta || {}), directorReferenceBindings: materialized.bindings }
    }
  }
}
