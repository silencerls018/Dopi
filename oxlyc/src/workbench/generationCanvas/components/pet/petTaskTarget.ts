import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'

type Task = {
  nodeId: string
  runId: string
  resultId?: string
  title: string
  state: 'running' | 'queued' | 'error' | 'recoverable' | 'download' | 'success'
  time: number
}

function taskOf(node: GenerationCanvasNode): Task | undefined {
  const run = node.runs?.[0]
  if (!node.id || !run?.id || run.status !== node.status) return
  const { status } = run
  const { result } = node
  const live = status === 'running' || status === 'queued'
  if (live && node.progress?.runId && node.progress.runId !== run.id) return
  if (status === 'success') {
    // Imports, output history, and an older result left on a rerun are
    // not the deliverable of the latest generation.
    if (!result?.id || result.id !== run.resultId || (run.taskId && result.taskId && result.taskId !== run.taskId)) return
    if (!result.downloadStatus && !(result.url || result.thumbnailUrl || result.assetId || result.assetRefId || result.text?.trim())) return
  }
  const time = live ? run.startedAt : run.completedAt ?? run.updatedAt
  if (!Number.isFinite(time)) return
  return {
    nodeId: node.id, runId: run.id, title: node.title, time,
    resultId: status === 'success' ? result?.id : undefined,
    state: status === 'success' && result?.downloadStatus === 'failed' ? 'download' : status,
  }
}

// Polling a provider should not move a different task under the pointer.
// Among idle tasks, an old failure must not bury a more recent delivery.
const priority = { running: 2, queued: 1, error: 0, recoverable: 0, download: 0, success: 0 }

export function petTaskShortcut(nodes: readonly GenerationCanvasNode[]) {
  let target: Task | undefined
  for (const node of nodes) {
    const task = taskOf(node)
    if (!task) continue
    if (!target || priority[task.state] > priority[target.state] ||
        (priority[task.state] === priority[target.state] && task.time > target.time)) target = task
  }
  return target
}

export function stillOnTask(nodes: readonly GenerationCanvasNode[], shown: Task) {
  const node = nodes.find(item => item.id === shown.nodeId)
  const current = node && taskOf(node)
  return !!current && current.runId === shown.runId && current.resultId === shown.resultId && current.state === shown.state
}
