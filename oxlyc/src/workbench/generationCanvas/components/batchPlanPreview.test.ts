import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BATCH_RUN_TOAST_ID, confirmAndRunPlan, describeBlockedNotice, runPlanWithToasts, useBatchPlanPreviewStore } from './batchPlanPreview'
import type { DependencyWavePlan } from '../runner/dependencyWaves'
import { runGenerationNodesByPlan } from '../runner/generationRunController'
import { verifyShotsAndReport } from '../agent/shotVerifyStore'
import { confirmDialog } from '../../../design/confirmDialogStore'

vi.mock('../../../design/confirmDialogStore', () => ({ confirmDialog: vi.fn() }))

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  toastPush: vi.fn(),
  mintSpendGrant: vi.fn(async () => 'retry-grant'),
  activeCanvas: '01B',
  origin: { projectId: 'p', canvasId: '01B', sceneName: '01B', nodeTitle: '' },
  nodes: [{ id: 'a', kind: 'image', title: 'A', position: { x: 0, y: 0 } }],
  edges: [],
}))

vi.mock('../../../ui/toast', () => ({
  toast: mocks.toast,
  useToastStore: { getState: () => ({ push: mocks.toastPush }) },
}))

vi.mock('../../api/taskApi', () => ({
  mintSpendGrant: mocks.mintSpendGrant,
}))

vi.mock('../runner/generationOwner', () => ({
  captureGenerationOrigin: () => ({ ...mocks.origin, canvasId: mocks.activeCanvas }),
  isOriginActive: (origin: typeof mocks.origin) => origin.canvasId === mocks.activeCanvas,
  originDocument: (origin: typeof mocks.origin) => ({ nodes: origin.canvasId === '01B' ? mocks.nodes : [
    { id: 'a', kind: 'image', title: '同 ID 的 02 镜头', shotIndex: 99 },
  ], edges: mocks.edges }),
}))

vi.mock('../agent/shotVerifyStore', () => ({ verifyShotsAndReport: vi.fn() }))

vi.mock('../runner/generationRunController', () => ({
  runGenerationNodesByPlan: vi.fn(async () => ({ totalCount: 1, successes: [], failures: [] })),
}))

function plan(over: Partial<DependencyWavePlan>): DependencyWavePlan {
  return { waves: [], blocked: [], edgesUsed: [], ...over }
}

it('runs a free pending reuse from the selection toolbar without requesting a spending grant', async () => {
  vi.clearAllMocks()
  const reuse = {id:'reuse',kind:'image',title:'站位',position:{x:0,y:0},meta:{blockingForVideoNodeId:'video',
    sceneDraftKey:'shot-blocking:video',shotBlockingPending:{mode:'reuse',sourceVideoId:'previous-video'}}}
  mocks.nodes.push(reuse)
  try {
    await confirmAndRunPlan(plan({waves:[['reuse']]}))
    expect(mocks.mintSpendGrant).not.toHaveBeenCalled()
    expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
  } finally {mocks.nodes.pop()}
})

describe('describeBlockedNotice — 批量「缺啥提示啥」', () => {
  it('无 blocked → null（不提示）', () => {
    expect(describeBlockedNotice(plan({ waves: [['a', 'b']] }))).toBeNull()
  })

  it('上游参考未生成被拦 → 提示「在等上游参考」', () => {
    const p = plan({
      waves: [['s1']],
      blocked: [{ nodeId: 's2', reason: 'missing-upstream', detail: '上游「创作工位」还没有生成结果' }],
    })
    const msg = describeBlockedNotice(p)
    expect(msg).toContain('1 个在等上游参考')
    expect(msg).toContain('先把它们生成')
  })

  it('循环引用单独计数', () => {
    const p = plan({
      blocked: [
        { nodeId: 'a', reason: 'cycle', detail: '与其他节点构成循环引用' },
        { nodeId: 'b', reason: 'missing-upstream', detail: 'x' },
      ],
    })
    const msg = describeBlockedNotice(p)!
    expect(msg).toContain('1 个在等上游参考')
    expect(msg).toContain('1 个存在循环引用')
  })
})

describe('runPlanWithToasts concurrency', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.activeCanvas = '01B'
    useBatchPlanPreviewStore.getState().cancel()
    vi.mocked(runGenerationNodesByPlan).mockResolvedValue({ totalCount: 1, successes: [], failures: [] })
    mocks.mintSpendGrant.mockResolvedValue('retry-grant')
  })

  it.each(['toolbar', 'preview'])('keeps %s submissions on 01B when authorization finishes on 02', async source => {
    let authorize!: (grant: string) => void
    mocks.mintSpendGrant.mockImplementationOnce(() => new Promise(resolve => { authorize = resolve }))
    const dependencyPlan = plan({ waves: [['a']] })
    if (source === 'preview') useBatchPlanPreviewStore.getState().open(dependencyPlan)
    const submitted = source === 'preview' ? useBatchPlanPreviewStore.getState().confirm() : confirmAndRunPlan(dependencyPlan)
    mocks.activeCanvas = '02'
    authorize('grant-01B')
    await submitted
    expect(runGenerationNodesByPlan).toHaveBeenCalledWith(dependencyPlan, { grantId: 'grant-01B', origin: mocks.origin })
    expect(mocks.activeCanvas).toBe('02')
  })

  it('does not retry a run replaced on its original canvas during authorization', async () => {
    const node = { id: 'failed', kind: 'image', title: '失败镜头', position: { x: 0, y: 0 }, status: 'error', runs: [{ id: 'old' }] }
    mocks.nodes.push(node)
    mocks.mintSpendGrant.mockImplementationOnce(async () => {
      node.runs[0].id = 'new'
      return 'grant'
    })
    try {
      await confirmAndRunPlan(plan({ waves: [['failed']] }), { expectedRuns: new Map([['failed', 'old']]) })
      expect(runGenerationNodesByPlan).not.toHaveBeenCalled()
    } finally { mocks.nodes.pop() }
  })

  it('passes the chosen concurrency to the dependency-wave runner', async () => {
    const dependencyPlan = plan({ waves: [['a']] })

    await runPlanWithToasts(dependencyPlan, { grantId: 'grant-1', concurrency: 4 })

    expect(runGenerationNodesByPlan).toHaveBeenCalledWith(dependencyPlan, {
      origin: mocks.origin,
      grantId: 'grant-1',
      concurrency: 4,
    })
  })

  it('updates start and terminal feedback through one stable notification id', async () => {
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 1,
      successes: [{ nodeId: 'a', result: { id: 'result-a', type: 'image', url: 'data:image/png;base64,a', createdAt: 1 } }],
      failures: [],
    })

    await runPlanWithToasts(plan({ waves: [['a']] }))

    expect(mocks.toastPush).toHaveBeenCalledTimes(2)
    expect(mocks.toastPush.mock.calls[0][0]).toMatchObject({ id: BATCH_RUN_TOAST_ID, ttl: false })
    expect(mocks.toastPush.mock.calls[1][0]).toMatchObject({ id: BATCH_RUN_TOAST_ID, type: 'success' })
  })

  it('lets the user cancel a batch refund retry before it can issue a new spending grant', async () => {
    const error = new Error('生成失败，积分将会在2小时内返还，请稍后重试 (taskId=123, kind=text_to_image)')
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({ totalCount: 1, successes: [], failures: [{ nodeId: 'a', error }] })
    await runPlanWithToasts(plan({ waves: [['a']] }))
    vi.mocked(confirmDialog).mockResolvedValueOnce(false)
    await mocks.toastPush.mock.calls[1][0].onAction()
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: '重新生成可能再次扣费' }))
    expect(mocks.mintSpendGrant).not.toHaveBeenCalled()
    expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
  })

  it('keeps the selected concurrency when the explicit retry action reruns failures', async () => {
    vi.mocked(runGenerationNodesByPlan)
      .mockResolvedValueOnce({
        totalCount: 1,
        successes: [],
        failures: [{ nodeId: 'a', error: new Error('mock failure') }],
      })
      .mockResolvedValueOnce({
        totalCount: 1,
        successes: [{ nodeId: 'a', result: { id: 'result-a', type: 'image', url: 'data:image/png;base64,a', createdAt: 1 } }],
        failures: [],
      })

    await runPlanWithToasts(plan({ waves: [['a']] }), { concurrency: 4 })
    const failedToast = mocks.toastPush.mock.calls[1][0]
    expect(failedToast).toMatchObject({
      id: BATCH_RUN_TOAST_ID,
      type: 'error',
      actionLabel: expect.any(String),
      onAction: expect.any(Function),
    })

    mocks.activeCanvas = '02'
    failedToast.onAction()
    await vi.waitFor(() => expect(runGenerationNodesByPlan).toHaveBeenCalledTimes(2))

    expect(runGenerationNodesByPlan).toHaveBeenLastCalledWith(expect.any(Object), {
      origin: mocks.origin,
      grantId: 'retry-grant',
      concurrency: 4,
    })
    expect(mocks.toastPush.mock.calls.slice(2).every(([input]) => input.id === BATCH_RUN_TOAST_ID)).toBe(true)
    expect(verifyShotsAndReport).not.toHaveBeenCalled()
    expect(mocks.activeCanvas).toBe('02')
  })
})
