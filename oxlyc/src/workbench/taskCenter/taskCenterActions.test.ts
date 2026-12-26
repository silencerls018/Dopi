import { beforeEach, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { confirmAndRunPlan } from '../generationCanvas/components/batchPlanPreview'
import { confirmAndRunNode } from '../generationCanvas/runner/generationRunController'
import { requestComfyuiCancel } from '../generationCanvas/runner/comfyuiTaskControl'
import { interruptTask, retryFailedTasks, retryTask, revealTaskNode } from './taskCenterActions'
import { confirmDialog } from '../../design/confirmDialogStore'

vi.mock('../../design/confirmDialogStore', () => ({ confirmDialog: vi.fn() }))

const documents = vi.hoisted(() => new Map<string, { nodes: GenerationCanvasNode[]; edges: [] }>())
vi.mock('../generationCanvas/runner/generationOwner', () => ({
  isOriginActive: (origin: { canvasId: string }) => origin.canvasId === '02',
  originDocument: (origin: { projectId: string; canvasId: string }) => documents.get(origin.projectId + '/' + origin.canvasId),
}))
vi.mock('../generationCanvas/runner/generationRunController', () => ({ confirmAndRunNode: vi.fn() }))
vi.mock('../generationCanvas/components/batchPlanPreview', () => ({ confirmAndRunPlan: vi.fn() }))
vi.mock('../generationCanvas/runner/comfyuiTaskControl', () => ({ requestComfyuiCancel: vi.fn() }))

beforeEach(() => {
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  documents.clear()
  vi.clearAllMocks()
})

function queuedTask(canvasId: string, status: 'running' | 'error', projectId = 'p') {
  const owner = { projectId, canvasId, sceneName: canvasId }
  const runId = projectId + '/' + canvasId + '/run'
  const node: GenerationCanvasNode = { id: 'shared', title: canvasId, kind: 'image', position: { x: 0, y: 0 }, status,
    progress: { phase: 'comfyui-node', updatedAt: 0 }, runs: [{ id: runId, status, startedAt: 0, updatedAt: 0 }] }
  documents.set(projectId + '/' + canvasId, { nodes: [node], edges: [] })
  const queue = useGenerationQueueStore.getState()
  const batchId = queue.enqueueBatch([['shared']], owner)
  queue.markRunning(batchId, 'shared', runId)
  if (status === 'error') queue.markSettled(batchId, 'shared', 'error')
  return { rowId: batchId + ':shared', node, origin: { ...owner, nodeTitle: canvasId }, runId }
}

it('cancels only the background 01B run and reveals only the foreground 02 row', () => {
  const a = queuedTask('01B', 'running')
  const b = queuedTask('02', 'running')
  const reveal = vi.fn()
  interruptTask(a.rowId)
  revealTaskNode(a.rowId, reveal)
  expect(reveal).not.toHaveBeenCalled()
  expect(requestComfyuiCancel).toHaveBeenCalledExactlyOnceWith(a.node, a.origin)
  revealTaskNode(b.rowId, reveal)
  expect(reveal).toHaveBeenCalledExactlyOnceWith('shared')
  a.node.runs![0].id = 'replacement'
  interruptTask(a.rowId)
  expect(requestComfyuiCancel).toHaveBeenCalledTimes(1)
})

it('checks for refunds before any retry, even when the first canvas has an ordinary failure', async () => {
  const normal = queuedTask('01B', 'error')
  const refund = queuedTask('02', 'error')
  refund.node.error = '生图服务异常，积分将会在2小时内返还，请稍后重新生成 (taskId=123, kind=text_to_image)'
  vi.mocked(confirmDialog).mockResolvedValue(false)
  await retryTask(refund.rowId)
  await retryFailedTasks([normal.rowId, refund.rowId])
  expect(confirmDialog).toHaveBeenCalledTimes(2)
  expect(confirmAndRunNode).not.toHaveBeenCalled()
  expect(confirmAndRunPlan).not.toHaveBeenCalled()
  vi.mocked(confirmDialog).mockResolvedValue(true)
  await retryFailedTasks([normal.rowId, refund.rowId])
  expect(confirmDialog).toHaveBeenCalledTimes(3)
  expect(confirmAndRunPlan).toHaveBeenCalledTimes(2)
  vi.mocked(confirmDialog).mockImplementationOnce(async () => { refund.node.runs![0].id = 'new'; return true })
  await retryTask(refund.rowId)
  expect(confirmAndRunNode).not.toHaveBeenCalled()
})

it('retries individual and grouped failures against each original project and canvas', async () => {
  const a = queuedTask('01B', 'error')
  const b = queuedTask('02', 'error')
  const c = queuedTask('01B', 'error', 'other-project')
  await retryTask(a.rowId)
  expect(confirmAndRunNode).toHaveBeenCalledExactlyOnceWith('shared', { origin: a.origin, expectedRunId: a.runId })
  await retryFailedTasks([a.rowId, b.rowId, c.rowId])
  expect(confirmAndRunPlan).toHaveBeenCalledTimes(3)
  expect(confirmDialog).not.toHaveBeenCalled()
  for (const task of [a, b, c]) {
    expect(confirmAndRunPlan).toHaveBeenCalledWith(expect.objectContaining({ waves: [['shared']] }),
      { origin: task.origin, expectedRuns: new Map([['shared', task.runId]]) })
  }
  a.node.runs![0].id = 'replacement'
  documents.delete('p/02')
  await retryTask(a.rowId)
  await retryFailedTasks([a.rowId, b.rowId])
  expect(confirmAndRunNode).toHaveBeenCalledTimes(1)
  expect(confirmAndRunPlan).toHaveBeenCalledTimes(3)
})
