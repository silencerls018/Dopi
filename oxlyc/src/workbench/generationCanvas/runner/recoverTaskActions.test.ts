import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWorkbenchTaskResultByVendor, mintSpendGrant, runWorkbenchTaskByVendor } from '../../api/taskApi'
import { doubaoConfirmationGrantKey, doubaoMediaPauseMessages } from '../../../../electron/shared/doubaoMediaPause'
import { getDesktopBridge, type DesktopBridge } from '../../../desktop/bridge'
import { getDesktopActiveProjectId, setDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useToastStore } from '../../../ui/toast'
import { createProjectCanvas, hydrateProjectCanvases, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { normalizeStoreSnapshot } from '../store/canvasSnapshotNormalizer'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { captureGenerationOrigin, originDocument } from './generationOwner'
import { confirmDoubaoVideo, dismissRecoverableNode, recoverNodeResult, reviewDoubaoVideo } from './recoverTaskActions'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
vi.mock('../../api/taskApi', async importOriginal => ({
  ...await importOriginal<typeof import('../../api/taskApi')>(), fetchWorkbenchTaskResultByVendor: vi.fn(),
  mintSpendGrant: vi.fn(), runWorkbenchTaskByVendor: vi.fn(),
}))
const graph = useGenerationCanvasStore.getState
const fetchResult = vi.mocked(fetchWorkbenchTaskResultByVendor)
const vendor = 'doubao-native-image'
const taskKind = 'text_to_image'
const modelKey = vendor + '/seedream-5.5'
function failedRun(index: number): GenerationNodeRunRecord {
  const taskId = 'media-12345678-1234-4132-8987-' + String(index).padStart(12, '0')
  const error = `原生输出为 1152x2047，与所选画幅 16:9 不一致；已保留原始结果，请勿重复提交。 原图：G:\\fixture\\${taskId}\\output\\doubao.png (taskId=${taskId}, kind=${taskKind})`
  return { id: 'run-' + index, status: 'error', error, taskId, query: { taskId, taskKind, vendor, modelKey },
    startedAt: index * 10, updatedAt: index * 10 + 5, completedAt: index * 10 + 4 }
}
const latest = failedRun(2)
const prior = failedRun(1)
const savedImage = { id: 'existing', type: 'image' as const, taskId: 'successful', createdAt: 1, url: 'oxlyc-local://asset/project/existing.png' }
const node: GenerationCanvasNode = {
  id: 'image', kind: 'image', title: '原图', prompt: '修改后的提示词', position: { x: 0, y: 0 }, categoryId: 'cast',
  status: 'error', error: latest.error, runs: [latest, prior], result: savedImage, history: [savedImage],
  meta: { modelKey: 'another-model', modelVendor: 'changed' },
}
function response(id: string) {
  return { vendor, result: { id, status: 'succeeded' as const, kind: taskKind as 'text_to_image', raw: {},
    assets: [{ type: 'image' as const, width: 1152, height: 2047, url: `oxlyc-local://asset/project/${id}.png` }],
    provenance: { provider: vendor, modelKey, timestamp: 90, params: { requestedAspectRatio: '16:9', actualAspectRatio: '9:16' } } } }
}

it.each(['running', 'failed'])('uses the original assistant delivery for a %s order without new spending', async status => {
  vi.clearAllMocks()
  const original = getDesktopActiveProjectId()
  const retryGeneration = vi.fn(async () => ({ status, error: '原订单状态' }))
  vi.mocked(getDesktopBridge).mockReturnValue({ capability: { retryGeneration } } as unknown as DesktopBridge)
  setDesktopActiveProjectId('project')
  try {
    const pending = { ...node, status: 'recoverable' as const, meta: { ...node.meta, capabilityGenerationId: latest.id },
      runs: [{ ...latest, status: 'recoverable' as const }] }
    graph().restoreSnapshot(hydrateProjectCanvases('project', {
      ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes: [pending], edges: [], groups: [] },
    }))
    await recoverNodeResult(node.id)
    expect(retryGeneration).toHaveBeenCalledExactlyOnceWith({ projectId: 'project',
      canvasId: useProjectCanvasStore.getState().activeCanvasId, deliveryId: latest.id })
    expect(graph().nodes[0]).toMatchObject({ status: status === 'failed' ? 'error' : 'recoverable', error: '原订单状态' })
    expect(runWorkbenchTaskByVendor).not.toHaveBeenCalled()
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(fetchResult).not.toHaveBeenCalled()
  } finally {
    setDesktopActiveProjectId(original)
    vi.mocked(getDesktopBridge).mockReset()
  }
})

describe('recovering saved Doubao images rejected for their aspect ratio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchResult.mockImplementation(async ({ taskId }) => response(taskId))
    graph().restoreSnapshot(hydrateProjectCanvases('project', {
      ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes: [node], edges: [], groups: [] },
    }))
  })

  it('offers a local lookup only on a matching, unresolved image error, without querying on open', () => {
    expect(graph().nodes[0]).toMatchObject({ status: 'recoverable', runs: [{ ...latest, status: 'recoverable' }, prior] })
    expect(fetchResult).not.toHaveBeenCalled()
    const unrelated = [
      { kind: 'video' }, { status: 'success' }, { error: 'other' }, { result: { ...savedImage, taskId: latest.taskId } },
      { history: [{ ...savedImage, taskId: latest.taskId }] }, { meta: { capabilityGenerationId: latest.id } },
      ...[{ status: 'success' }, { resultId: 'already-imported' }, { query: undefined }, { taskId: prior.taskId },
        { query: { ...latest.query, vendor: 'other' } }, { query: { ...latest.query, modelKey: 'other' } },
        { query: { ...latest.query, taskKind: 'text_to_video' } }].map(patch => ({ runs: [{ ...latest, ...patch }] })),
      ...['原生图片透明通道与所选背景不一致；已保留原始结果，请勿重复提交。', latest.error!.replace('画幅', '分辨率'),
        prior.error].map(error => ({ error, runs: [{ ...latest, error }] })),
    ]
    for (const patch of unrelated) {
      const input = { ...node, ...patch }
      expect(normalizeStoreSnapshot({ nodes: [input] }).nodes[0]).toEqual(input)
    }
  })

  it('retrieves each original once, keeps the latest on the node and the rest in history without splitting the cast card', async () => {
    await Promise.all([recoverNodeResult(node.id), recoverNodeResult(node.id)])
    expect(fetchResult).toHaveBeenCalledTimes(2)
    for (const [index, run] of [latest, prior].entries()) {
      expect(fetchResult).toHaveBeenNthCalledWith(index + 1, { ...run.query, projectId: 'project', nodeId: node.id,
        nodeTitle: node.title, sceneName: expect.any(String), prompt: '' })
    }
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(runWorkbenchTaskByVendor).not.toHaveBeenCalled()
    expect(graph().nodes).toHaveLength(1)
    const saved = graph().nodes[0]
    expect(saved).toMatchObject({ status: 'success', prompt: node.prompt, meta: { modelKey: 'another-model' },
      result: { taskId: latest.taskId, width: 1152, height: 2047, model: modelKey, createdAt: latest.completedAt,
        provenance: { params: { actualAspectRatio: '9:16', requestedAspectRatio: '16:9' } } } })
    expect(saved.result?.batchResults).toBeUndefined()
    expect(saved.history?.map(r => r.taskId)).toEqual([latest.taskId, prior.taskId, savedImage.taskId])
    for (const [index, run] of [latest, prior].entries()) {
      const image = saved.history![index]
      expect(image.createdAt).toBe(run.completedAt)
      expect(image.provenance?.prompt).toBeUndefined()
      expect(saved.runs![index]).toMatchObject({ taskId: run.taskId, status: 'success', resultId: image.id, completedAt: run.completedAt })
    }
  })

  it('keeps both originals on the submitting canvas when a different scene is opened', async () => {
    const origin = captureGenerationOrigin(node.title)
    const pending = recoverNodeResult(node.id)
    createProjectCanvas('1-2')
    graph().restoreSnapshot({ nodes: [{ ...node, title: 'another', status: 'success', runs: [], error: undefined }] })
    await pending
    expect(graph().nodes[0]).toMatchObject({ title: 'another', status: 'success', result: savedImage, history: [savedImage] })
    expect(originDocument(origin)?.nodes[0].history?.map(r => r.taskId)).toEqual([latest.taskId, prior.taskId, savedImage.taskId])
  })

  it('restores an image edit with its own model and does not mix in an earlier text-to-image request', async () => {
    const query = { ...latest.query!, taskKind: 'image_edit' as const, modelKey: vendor + '/seedream-4.5' }
    const error = latest.error!.replace('text_to_image', 'image_edit')
    graph().restoreSnapshot({ nodes: [{ ...node, error, runs: [{ ...latest, query, error }, prior] }] })
    const receipt = response(query.taskId)
    fetchResult.mockResolvedValueOnce({ vendor, result: { ...receipt.result, kind: 'image_edit' } })
    await recoverNodeResult(node.id)
    expect(fetchResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...query, prompt: '' }))
    expect(graph().nodes[0]).toMatchObject({ status: 'success', result: { taskId: latest.taskId, model: modelKey },
      history: [{ taskId: latest.taskId }, savedImage], runs: [{ status: 'success', query }, prior] })
  })

  it('keeps recovery available for a mismatched receipt, and still restores the latest if the previous file is missing', async () => {
    fetchResult.mockResolvedValueOnce(response(prior.taskId!))
    await recoverNodeResult(node.id)
    expect(graph().nodes[0]).toMatchObject({ status: 'recoverable', error: latest.error, result: savedImage })
    expect(fetchResult).toHaveBeenCalledTimes(1)
    fetchResult.mockResolvedValueOnce(response(latest.taskId!)).mockRejectedValueOnce(new Error('missing file'))
    await recoverNodeResult(node.id)
    expect(graph().nodes[0]).toMatchObject({ status: 'success', result: { taskId: latest.taskId },
      history: [{ taskId: latest.taskId }, savedImage], runs: [{ status: 'success' }, prior] })
  })

  it('does not resurrect a dismissed recovery on the next project open', () => {
    dismissRecoverableNode(node.id)
    graph().restoreSnapshot({ nodes: graph().nodes })
    expect(graph().nodes[0].status).toBe('error')
    expect(fetchResult).not.toHaveBeenCalled()
  })
})

it.each(['请连接原账号', doubaoMediaPauseMessages.parameters, doubaoMediaPauseMessages.continued])('checks the original Doubao video with feedback for a confirmed pause (%s)', async reason => {
  vi.clearAllMocks()
  const feedback = vi.spyOn(useToastStore.getState(), 'push')
  const vendor = 'doubao-native-video'
  const query = { vendor, modelKey: vendor + '/seedance-2.0-fast', taskId: latest.taskId!, taskKind: 'image_to_video' as const }
  const pending = { ...node, id: 'clip', kind: 'video' as const, status: 'recoverable' as const, result: undefined, history: [],
    error: '暂时无法确认进度', runs: [{ ...latest, query, status: 'recoverable' as const, error: '暂时无法确认进度' }] }
  graph().restoreSnapshot(hydrateProjectCanvases('project', {
    ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes: [pending], edges: [], groups: [] },
  }))
  fetchResult.mockResolvedValueOnce({ vendor, result: { id: query.taskId, status: 'running', kind: query.taskKind,
    raw: { doubaoProgress: 'paused', fail_reason: reason }, assets: [] } })
  await recoverNodeResult('clip')
  expect(fetchResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...query, resumeDoubao: true }))
  expect(graph().nodes[0]).toMatchObject({ status: 'recoverable', error: reason })
  if (reason === '请连接原账号') expect(feedback).not.toHaveBeenCalled()
  else expect(feedback).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('暂未返回视频') }))
  feedback.mockRestore()
  expect(runWorkbenchTaskByVendor).not.toHaveBeenCalled()
  expect(mintSpendGrant).not.toHaveBeenCalled()
})

describe('confirming an existing Doubao video on the canvas', () => {
  const query = { vendor: 'doubao-native-video', modelKey: 'doubao-native-video/seedance-2.0-fast',
    taskId: latest.taskId!, taskKind: 'image_to_video' as const }
  const review = { taskId: query.taskId, token: 'a'.repeat(64), text: '视频生成参数确认' }
  const read = vi.fn(async () => review)
  const send = vi.fn(async () => {})
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getDesktopBridge).mockReturnValue({ nativeMedia: {
      reviewDoubaoVideo: read, confirmDoubaoVideo: send,
    } } as unknown as DesktopBridge)
    vi.mocked(mintSpendGrant).mockResolvedValue('single-use')
    const error = doubaoMediaPauseMessages.parameters
    const paused = { ...node, id: 'clip', kind: 'video' as const, status: 'recoverable' as const, result: undefined, history: [],
      error, runs: [{ ...latest, query, status: 'recoverable' as const, error }] }
    graph().restoreSnapshot(hydrateProjectCanvases('project', {
      ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes: [paused], edges: [], groups: [] },
    }))
  })

  it('reviews without spending and spends once for the selected task only, then observes without restarting it', async () => {
    const result = await reviewDoubaoVideo('clip')
    const target = { projectId: 'project', nodeId: 'clip', taskId: query.taskId }
    expect(read).toHaveBeenCalledExactlyOnceWith(target)
    expect(mintSpendGrant).not.toHaveBeenCalled()
    fetchResult.mockResolvedValueOnce({ vendor: query.vendor, result: { id: query.taskId, status: 'running', kind: query.taskKind,
      raw: { doubaoProgress: 'paused', fail_reason: doubaoMediaPauseMessages.sent }, assets: [] } })
    const first = confirmDoubaoVideo('clip', result)
    await expect(confirmDoubaoVideo('clip', result)).rejects.toThrow()
    await first
    expect(mintSpendGrant).toHaveBeenCalledExactlyOnceWith([doubaoConfirmationGrantKey('clip', query.taskId)], 1)
    expect(send).toHaveBeenCalledExactlyOnceWith({ ...target, token: review.token, grantId: 'single-use' })
    expect(fetchResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(query))
    expect(fetchResult.mock.calls[0][0].resumeDoubao).toBeUndefined()
    expect(graph().nodes[0].error).toBe(doubaoMediaPauseMessages.sent)
    await expect(confirmDoubaoVideo('clip', result)).rejects.toThrow()
    expect(runWorkbenchTaskByVendor).not.toHaveBeenCalled()
  })

  it('rejects a stale review before spending and a project switch while getting authorization before sending', async () => {
    await expect(confirmDoubaoVideo('clip', { ...review, taskId: 'different' })).rejects.toThrow()
    expect(mintSpendGrant).not.toHaveBeenCalled()
    vi.mocked(mintSpendGrant).mockImplementationOnce(async () => {
      useProjectCanvasStore.setState({ projectId: 'other-project' })
      return 'old-project-grant'
    })
    await expect(confirmDoubaoVideo('clip', review)).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
    expect(fetchResult).not.toHaveBeenCalled()
    expect(runWorkbenchTaskByVendor).not.toHaveBeenCalled()
  })
})
