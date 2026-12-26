// 批量执行计划预览态(harness S2b,样张方案 A:画布原位确认)。
// 进入预览不等于开始生成；只有点击「按计划生成」才会真正调用供应商。
import { create } from 'zustand'
import { toast, useToastStore } from '../../../ui/toast'
import { runGenerationNodesByPlan } from '../runner/generationRunController'
import { mintSpendGrant } from '../../api/taskApi'
import { buildDependencyWaves, type DependencyWavePlan } from '../runner/dependencyWaves'
import { chargeableBatchIds } from '../runner/pendingShotBatch'
import { captureGenerationOrigin, isOriginActive, originDocument, type GenerationOrigin } from '../runner/generationOwner'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { verifyShotsAndReport } from '../agent/shotVerifyStore'
import { creditRefundNotice } from '../../observability/creditRefundNotice'
import { confirmRefundRetry } from './confirmRefundRetry'
import i18n from '../../../i18n'

export const BATCH_RUN_TOAST_ID = 'canvas-batch-run'

type BatchPlanPreviewState = {
  plan: DependencyWavePlan | null
  origin: GenerationOrigin | null
  running: boolean
  open: (plan: DependencyWavePlan) => void
  cancel: () => void
  confirm: () => Promise<void>
}

export const useBatchPlanPreviewStore = create<BatchPlanPreviewState>()((set, get) => ({
  plan: null,
  origin: null,
  running: false,
  open: (plan) => set({ plan, origin: captureGenerationOrigin(''), running: false }),
  cancel: () => set({ plan: null, origin: null, running: false }),
  confirm: async () => {
    const { plan, origin, running } = get()
    if (!plan || !origin || running || !isOriginActive(origin)) return
    set({ running: true })
    // 计划 overlay 的「按计划生成」点击本身 = 真人手势 → 铸付费令牌（绑本批节点）。
    let grantId: string
    try {
      grantId = await grantForPlan(plan, origin)
    } catch (error) {
      if (get().plan === plan) set({ running: false })
      toast(
        error instanceof Error && error.message
          ? error.message
          : i18n.t('generationCommon.batchPlan.authorizationFailed'),
        'error',
      )
      return
    }
    if (get().plan !== plan) return
    set({ plan: null, origin: null, running: false })
    await runPlanWithToasts(plan, { grantId, origin })
  },
}))

async function grantForPlan(plan: DependencyWavePlan, origin: GenerationOrigin): Promise<string> {
  const doc = originDocument(origin)
  if (!doc) throw new Error('原画布已移除')
  const ids = plan.waves.flat()
  const nodeIds = new Set(doc.nodes.map(node => node.id))
  if (ids.some(id => !nodeIds.has(id))) throw new Error('原画布中的生成节点已移除')
  const payable = chargeableBatchIds(ids, doc.nodes)
  return payable.length ? mintSpendGrant(payable) : ''
}

/**
 * 被拦下的节点(上游参考没生成 / 循环) → 人话提示文案；无 blocked 返回 null。
 * 「缺啥提示啥」：不再把 blocked 算进总数静默丢，而是明确告诉用户哪些没跑、为什么、怎么办。
 */
export function describeBlockedNotice(plan: DependencyWavePlan): string | null {
  if (plan.blocked.length === 0) return null
  const cycle = plan.blocked.filter((b) => b.reason === 'cycle').length
  const waiting = plan.blocked.length - cycle
  const parts: string[] = []
  if (waiting > 0) parts.push(i18n.t('generationCommon.batchPlan.waitingUpstream', { count: waiting }))
  if (cycle > 0) parts.push(i18n.t('generationCommon.batchPlan.cyclicReferences', { count: cycle }))
  return i18n.t('generationCommon.batchPlan.blockedNotice', {
    details: parts.join(i18n.t('generationCommon.batchPlan.detailSeparator')),
  })
}

/**
 * 用户直发批量（框选「生成 N 个」）：轻确认 + 铸令牌 + 跑。取消则零调用零扣费。
 * 抽到此处而非内联进 GenerationCanvas（巨壳 800 行顶格，不喂）。
 */
export async function confirmAndRunPlan(
  plan: DependencyWavePlan,
  options: { concurrency?: number; origin?: GenerationOrigin; expectedRuns?: ReadonlyMap<string, string> } = {},
): Promise<void> {
  const origin = options.origin ?? captureGenerationOrigin('')
  const isCurrentRetry = () => {
    if (!options.expectedRuns?.size) return true
    const nodes = originDocument(origin)?.nodes
    return [...options.expectedRuns].every(([id, runId]) => nodes?.some(node =>
      node.id === id && node.status === 'error' && node.runs?.[0]?.id === runId))
  }
  if (!isCurrentRetry()) return
  if (!plan.waves.flat().length) {
    await runPlanWithToasts(plan, { origin }) // 无可跑 → 复用人话 toast 报「为什么不能跑」
    return
  }
  let grantId: string
  try {
    grantId = await grantForPlan(plan, origin)
  } catch (error) {
    toast(
      error instanceof Error && error.message
        ? error.message
        : i18n.t('generationCommon.batchPlan.authorizationFailed'),
      'error',
    )
    return
  }
  if (isCurrentRetry()) await runPlanWithToasts(plan, { grantId, concurrency: options.concurrency, origin })
}

/** 按计划真实生成 + 进度人话 toast。「全部生成」与 S6b agent 受理路径共用(单一执行口)。
 * grantId：付费守卫令牌（确认后铸），随 plan 下到每个节点的 request.extras 供主进程核验。 */
export async function runPlanWithToasts(
  plan: DependencyWavePlan,
  options: { grantId?: string; concurrency?: number; origin?: GenerationOrigin } = {},
): Promise<void> {
  const origin = options.origin ?? captureGenerationOrigin('')
  const waves = plan.waves
  const runnable = waves.flat().length
  const notice = describeBlockedNotice(plan)
  if (runnable === 0) {
    // 全被拦：别静默，说清原因
    toast(
      notice
        ? i18n.t('generationCommon.batchPlan.unavailable', { notice })
        : i18n.t('generationCommon.batchPlan.noRunnableNodes'),
      'error',
    )
    return
  }
  // 启动反馈（用户强调）：有依赖（多波）= 不是全并发，要先生成上游参考、再生成下游镜头。说清楚，
  // 否则用户以为"只跑一个/卡住了"。单波则直接并发（并发上限 6）。
  const firstWave = waves[0].length
  const startMsg =
    waves.length > 1
      ? i18n.t('generationCommon.batchPlan.multiWaveStart', {
          waves: waves.length,
          count: runnable,
          firstWave,
          remaining: runnable - firstWave,
        })
      : i18n.t('generationCommon.batchPlan.start', { count: runnable })
  useToastStore.getState().push({
    id: BATCH_RUN_TOAST_ID,
    message: startMsg,
    type: 'info',
    ttl: false,
    dismissible: true,
  })
  try {
    const result = await runGenerationNodesByPlan(plan, {
      origin,
      ...(options.grantId ? { grantId: options.grantId } : {}),
      ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    })
    const okCount = result.successes.length
    const failCount = result.failures.length
    // 完成汇总：把「还有谁没跑、为什么」(notice) 并进同一条，不再跑完补弹第二条（消除连环弹，弹窗审计）。
    const tail = notice ? i18n.t('generationCommon.batchPlan.blockedTail', { notice }) : ''
    if (failCount === 0) {
      useToastStore.getState().push({
        id: BATCH_RUN_TOAST_ID,
        message: i18n.t('generationCommon.batchPlan.completed', { count: okCount, tail }),
        type: notice ? 'warning' : 'success',
      })
    } else {
      // 失败汇总挂「重试失败的 N 个」一键动作（样张拍板 2026-07-29）：只对失败节点重建依赖波次
      // → 重新轻确认（新令牌，不绕付费闸）→ 并发重跑；成功的不重付。上游仍缺果的会再次被
      // 人话拦下（describeBlockedNotice），不静默。ttl 放宽到 12s 给动作留点击窗口。
      const failureIds = result.failures.map((failure) => failure.nodeId)
      const failedRuns = new Map(useGenerationQueueStore.getState().entries.flatMap(entry =>
        entry.batchId === result.batchId && entry.runId && entry.state === 'error' ? [[entry.nodeId, entry.runId] as const] : []))
      const message =
        okCount === 0
          ? i18n.t('generationCommon.batchPlan.failed', { count: failCount, tail })
          : i18n.t('generationCommon.batchPlan.partiallyCompleted', { successes: okCount, failures: failCount, tail })
      useToastStore.getState().push({
        id: BATCH_RUN_TOAST_ID,
        message,
        type: okCount === 0 ? 'error' : 'warning',
        ttl: 12_000,
        actionLabel: i18n.t('generationCommon.batchPlan.retryFailed', { count: failCount }),
        onAction: async () => {
          if (result.failures.some(({ error }) => creditRefundNotice(error.message)) && !(await confirmRefundRetry())) return
          const doc = originDocument(origin)
          if (!doc) return
          const retryIds = failureIds.filter(id => doc.nodes.some(node => node.id === id &&
            (!failedRuns.has(id) || (node.runs?.[0]?.id === failedRuns.get(id) && node.status === 'error'))))
          if (!retryIds.length) return
          const expectedRuns = new Map([...failedRuns].filter(([id]) => retryIds.includes(id)))
          void confirmAndRunPlan(buildDependencyWaves(retryIds, doc), { concurrency: options.concurrency, origin, expectedRuns })
        },
      })
    }
    // Stage 1:生成完成 → 对成功的「镜头」节点(有 shotIndex,排除锚卡)跑画面校验(fire-and-forget,
    // 不阻塞完成 toast;verify 失败静默,绝不把生成完成拖红)。
    if (okCount > 0 && isOriginActive(origin)) {
      const nodes = originDocument(origin)!.nodes
      const shotIds = result.successes
        .map((s) => s.nodeId)
        .filter((id) => typeof nodes.find((n) => n.id === id)?.shotIndex === 'number')
      if (shotIds.length > 0) void verifyShotsAndReport(shotIds, origin)
    }
  } catch (error: unknown) {
    useToastStore.getState().push({
      id: BATCH_RUN_TOAST_ID,
      message: error instanceof Error && error.message ? error.message : i18n.t('generationCommon.batchPlan.exception'),
      type: 'error',
    })
  }
}
