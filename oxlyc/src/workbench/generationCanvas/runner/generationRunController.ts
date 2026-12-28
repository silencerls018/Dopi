import { createRunId } from '../store/canvasIds'
import { isRetiredCanvasKind } from '../../../../electron/shared/canvasControl'
import { snapshotShotBlockingCue } from '../../../../electron/shared/shotBlockingResultCue'
import { hasBoundVideoAssetMentions, hasVideoCardMentions, videoPromptReferenceMedia } from '../../../../electron/shared/drama/videoCardSubmission'
import { captureGenerationOrigin, generationRunTarget, isOriginActive, originDocument, originSiblingCanvases, editInactiveCanvas, type GenerationOrigin } from './generationOwner'
import { liveNodeRuns } from '../store/liveNodeRuns'
import { uiText } from '../../../../electron/i18n/uiText'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { getDesktopBridge } from '../../../desktop/bridge'
import { needsElevenLabsClone } from '../model/elevenLabsVoiceSamples'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { toast } from '../../../ui/toast'
import { mintSpendGrant } from '../../api/taskApi'
import { generationNodeExecutor, type GenerationNodeExecutor } from './generationNodeExecutor'
import { narrateProgress } from '../../observability/narrate'
import { ComfyuiTaskCancelledError, clearComfyuiCancel, isComfyuiCancelRequested, isComfyuiTaskCancelledError } from './comfyuiTaskControl'
import { isRecoverableTimeoutError } from './recoverableTimeout'
import { recordModelFailure, recordModelSuccess } from './modelHealthMemory'
import {
  beginSingletonBatch,
  isEntryCancelled,
  useGenerationQueueStore,
  waitForQueueGate,
} from './generationQueueStore'
// 错误分类(classifyGenerationError)已抽到 observability/classifyError(人话叶子层,生成域+对话域共用);
// 这里 re-export 保持 NodeErrorReport / classifyGenerationError.test 等既有 import 不破。
export { classifyGenerationError, type GenerationErrorReport } from '../../observability/classifyError'
import { buildDependencyWaves, type DependencyWavePlan } from './dependencyWaves'
import { runBatchShot } from './pendingShotBatch'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { archetypeForNode, referenceAssetKindForNode, resolveSubmissionMode } from '../agent/referenceEdgeCapability'
import {
  applyArchetypeModeSwitch,
  currentArchetypeMode,
  hasArchetypeArrayReferences,
} from '../nodes/controls/archetypeMeta'
import { plannedGenerationMedium, resolveTaskArchetype } from './catalogTaskResolve'
import i18n from '../../../i18n'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { isDepthVideoNode, readDepthVideoSettings } from '../nodes/depthVideoNode'
import { isProductionShot, prepareCanvasShot } from './sceneBlocking'
import { CatalogTaskFailure, ShotReferenceError } from './catalogTaskFailure'
import { blockingNodeImageNotice, captureBlockingImage, deliverBlockingImage } from '../../../../electron/shared/blockingImageDelivery'
import { shotBlockingDraftKey } from '../../../../electron/shared/shotBlockingDraft'

export type RunGenerationNodeOptions = {
  executor?: GenerationNodeExecutor
  origin?: GenerationOrigin
  retry?: {
    maxAttempts?: number
    baseDelayMs?: number
  }
  /** 付费守卫令牌：真人确认后铸的 grantId，透传到 executor → request.extras 供主进程核验。 */
  grantId?: string
  /** 队列批次 id（任务中心的调度真相源，见 generationQueueStore）。不传 = 单发，内部自建 1 节点批次。 */
  batchId?: string
}

async function runDepthVideoNode(nodeId: string): Promise<GenerationNodeResult> {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((item) => item.id === nodeId)
  if (!node || !isDepthVideoNode(node)) throw new Error('深度视频节点不存在')
  const sourceNodeId = String(node.meta?.depthVideoSourceNodeId || '')
  const source = store.nodes.find((item) => item.id === sourceNodeId)
  const sourceUrl = source?.result?.type === 'video' ? source.result.url : ''
  if (!sourceUrl) throw new Error('源视频不存在或尚未生成')
  const projectId = useProjectCanvasStore.getState().projectId
  const bridge = getDesktopBridge()
  if (!projectId || !bridge?.video?.generateDepth) throw new Error('当前桌面版本不支持本地深度视频，请重启更新后的应用')
  const origin = captureGenerationOrigin(node.title)
  const run = store.appendNodeRun(nodeId, { status: 'running' })
  liveNodeRuns.add(run.id, origin, 'video')
  const target = generationRunTarget(origin, nodeId, run.id)
  target.progress({ phase: 'depth-video', message: uiText('processingInBackgroundQueuedWhenBusy'), percent: 5 })
  try {
    const output = await bridge.video.generateDepth({
      projectId,
      ownerNodeId: nodeId,
      sourceUrl,
      settings: readDepthVideoSettings(node),
    })
    const result: GenerationNodeResult = {
      id: `depth-video-${Date.now()}`,
      type: 'video',
      url: output.url,
      assetId: output.assetId,
      model: output.model,
      taskKind: 'video',
      createdAt: Date.now(),
      provenance: {
        provider: 'local', modelKey: output.model,
        params: readDepthVideoSettings(node), timestamp: Date.now(),
      },
    }
    target.complete(result)
    await persistActiveWorkbenchProjectNow()
    return result
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error)
    const message = raw.replace(/^Error invoking remote method 'oxlyc:video:generate-depth':\s*(?:Error:\s*)?/u, '')
    target.status('error', message)
    await persistActiveWorkbenchProjectNow()
    throw new Error(message, { cause: error })
  } finally {
    liveNodeRuns.delete(run.id)
  }
}

type GenerationRunContext = {
  nodes?: GenerationCanvasNode[]
  edges?: GenerationCanvasEdge[]
}

type RetryableGenerationError = Error & {
  status?: number
  code?: unknown
}

const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_BASE_DELAY_MS = 350

function isRetryableGenerationError(error: unknown): boolean {
  // A provider may say "timeout" in a final rejection. It already accepted the task.
  if (error instanceof CatalogTaskFailure) return false
  if (error instanceof TypeError) return true
  if (!(error instanceof Error)) return false
  const candidate = error as RetryableGenerationError
  if (typeof candidate.status === 'number') {
    return (
      candidate.status === 408 ||
      candidate.status === 409 ||
      candidate.status === 425 ||
      candidate.status === 429 ||
      candidate.status >= 500
    )
  }
  const message = candidate.message.trim().toLowerCase()
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('socket') ||
    message.includes('timeout') ||
    message.includes('temporarily unavailable') ||
    message.includes('rate limit')
  )
}

function normalizeRetryAttempts(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_ATTEMPTS
  return Math.max(1, Math.min(5, Math.floor(value)))
}

function normalizeBaseDelayMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_BASE_DELAY_MS
  return Math.max(0, Math.min(3_000, Math.floor(value)))
}

async function waitForRetry(attempt: number, baseDelayMs: number): Promise<void> {
  if (baseDelayMs <= 0) return
  await new Promise((resolve) => globalThis.setTimeout(resolve, baseDelayMs * 2 ** Math.max(0, attempt - 1)))
}

/**
 * 提交前对账「生成方式 × 活边参考」（2026-07-28 群反馈根治）：当前模式一条参考边都收不下、档案里
 * 有能收的模式 → 切过去（与建边 autoPromoteTargetModeForEdge 同一套语义，ModeBar 同步翻转）。
 * 建边时的 auto-promote 只覆盖「建边那一刻」，换模型（archetype 失配落回默认 t2i）、存量边都够不到；
 * 停在 t2i 的节点会在投影层（buildArchetypeInputParams 空槽互斥）把挂着的参考静默丢掉、付费发出
 * 纯文生（「男的角色图生成出女的」根因）。挂在唯一提交咽喉 runGenerationNode 入口，整类不再复发。幂等。
 */
export function reconcileNodeModeWithConnectedReferences(nodeId: string): void {
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find((candidate) => candidate.id === nodeId)
  if (!node || isRetiredCanvasKind(node.kind)) return
  const nextModeId = resolveSubmissionMode(node, state.nodes, state.edges)
  if (!nextModeId) return
  const archetype = archetypeForNode(node)
  if (!archetype) return
  state.updateNode(nodeId, {
    meta: applyArchetypeModeSwitch((node.meta || {}) as Record<string, unknown>, archetype, nextModeId),
  })
}

export async function runGenerationNode(
  nodeId: string,
  options: RunGenerationNodeOptions = {},
): Promise<GenerationNodeResult> {
  const id = String(nodeId || '').trim()
  if (!id) throw new Error('nodeId is required')

  const scope = options.origin ?? captureGenerationOrigin('')
  if (isOriginActive(scope)) reconcileNodeModeWithConnectedReferences(id)
  else editInactiveCanvas(scope, draft => {
    const node = draft.nodes.find(item => item.id === id)
    if (!node || isRetiredCanvasKind(node.kind)) return
    const mode = resolveSubmissionMode(node, draft.nodes, draft.edges)
    const archetype = mode && archetypeForNode(node)
    if (mode && archetype) node.meta = applyArchetypeModeSwitch(node.meta || {}, archetype, mode)
  })
  const initialState = originDocument(scope)
  if (!initialState) throw new Error('原画布已移除')
  const initialNode = initialState.nodes.find((node) => node.id === id)
  if (!initialNode) throw new Error('node not found')
  if (isRetiredCanvasKind(initialNode.kind)) {
    throw new Error(i18n.t('generationCommon.composer.unsupportedKind', { kind: initialNode.title }))
  }
  const shotVideo = initialNode.meta?.blockingForVideoNodeId
  const deliveryId = initialNode.meta?.capabilityGenerationId
  if (initialNode.kind === 'image' && typeof shotVideo === 'string' && initialNode.meta?.sceneDraftKey === shotBlockingDraftKey(shotVideo)
    && typeof deliveryId === 'string' && ['queued', 'running', 'recoverable'].includes(initialNode.status ?? '')
    && initialNode.runs?.some(run => run.id === deliveryId && ['queued', 'running', 'recoverable'].includes(run.status))) {
    const message = '本镜已有已提交或待交付的站位图任务，请先找回原任务。'
    toast(message, 'warning')
    throw new Error(message)
  }
  if (needsElevenLabsClone(initialNode, initialState.nodes, initialState.edges)) throw new Error('请先创建连线样本的克隆音色，或在声音节点中选择“改用已有音色”。')
  if (getGenerationNodeExecutionKind(initialNode.kind) === 'video') {
    const archetype = archetypeForNode(initialNode)
    const mode = archetype ? currentArchetypeMode(archetype, initialNode.meta) : null
    const hasMediaEdges = initialState.edges.some(edge => edge.target === id && initialState.nodes.some(
      source => source.id === edge.source && Boolean(referenceAssetKindForNode(source)),
    ))
    if (mode && mode.slots.length === 0 && hasMediaEdges) {
      throw new Error('当前视频模式不接收素材参考。请手动选择全能参考等模式，或断开素材连线后生成。')
    }
  }
  if (!canRunGenerationNode(initialNode, { nodes: initialState.nodes, edges: initialState.edges })) {
    throw new Error(
      initialNode.kind === 'video'
        ? '视频节点缺少上游真实图片或视频资产 URL。请先生成或选择首帧/参考图后再生成视频。'
        : `暂不支持「${initialNode.kind}」类型节点的生成`,
    )
  }

  // 队列登记：批量路径由 runGenerationNodesByPlan 预先整批登记（含后续波次），单发路径自建 1 节点批次。
  // markRunning 只把 queued 翻成 running（幂等），所以两条路都能安全调。
  const ownsBatch = !options.batchId
  const batchId = options.batchId ?? beginSingletonBatch(id, scope)

  const now = Date.now()
  const shotBlockingCue = snapshotShotBlockingCue(initialNode)
  const run = { id: createRunId(id), status: 'queued' as const, startedAt: now, updatedAt: now,
    ...(shotBlockingCue && { shotBlockingCue }) }
  useGenerationQueueStore.getState().markRunning(batchId, id, run.id)
  const origin = { ...scope, nodeTitle: initialNode.title }
  if (isOriginActive(origin)) useGenerationCanvasStore.getState().appendNodeRun(id, run)
  else editInactiveCanvas(origin, draft => {
    const node = draft.nodes.find(item => item.id === id)
    if (node) Object.assign(node, { status: run.status, error: undefined, progress: undefined, runs: [run, ...(node.runs || [])] })
  })
  const target = generationRunTarget(origin, id, run.id)
  liveNodeRuns.add(run.id, origin, plannedGenerationMedium(initialNode) ?? 'other')
  target.progress({
    runId: run.id,
    phase: 'queued',
    message: narrateProgress('queued'),
    percent: 0,
  })

  let executionStarted = false
  try {
    const executor = options.executor ?? generationNodeExecutor
    const blockingBridge = getDesktopBridge()?.sceneBlocking
    const imageDraft = blockingBridge && initialNode.kind === 'image'
      ? await captureBlockingImage(initialNode.meta, initialNode.prompt || '', origin.projectId, origin.canvasId, blockingBridge.inspect,
        getDesktopBridge()?.blockingGeneration?.previewLocalDraft) : undefined
    const imagePlan = imageDraft?.plan
    if (imageDraft) {
      const current = originDocument(origin)?.nodes.find(node => node.id === id)
      if (!current || current.locked || current.runs?.[0]?.id !== run.id || current.prompt !== initialNode.prompt ||
        current.meta?.sceneBlockingSceneId !== initialNode.meta?.sceneBlockingSceneId ||
        current.meta?.sceneBlockingSlot !== initialNode.meta?.sceneBlockingSlot) {
        throw new Error('站位图片节点已更新，请核对节点后再生成。')
      }
      if (imagePlan && (current.prompt !== imagePlan.prompt || current.meta?.sceneBlockingPlanPrompt !== imagePlan.prompt)) {
        const patch = { prompt: imagePlan.prompt, meta: { ...current.meta, sceneBlockingPlanPrompt: imagePlan.prompt } }
        if (isOriginActive(origin)) useGenerationCanvasStore.getState().updateNode(id, patch, { undo: false })
        else editInactiveCanvas(origin, draft => {
          const node = draft.nodes.find(item => item.id === id)
          if (node?.runs?.[0]?.id === run.id) Object.assign(node, patch)
        })
      }
    }
    const requestNode = imageDraft ? { ...initialNode, prompt: imageDraft.prompt } : initialNode
    const otherCanvases = getGenerationNodeExecutionKind(initialNode.kind) === 'video' ? originSiblingCanvases(origin) : undefined
    const shot = isProductionShot(initialNode) ? await prepareCanvasShot(initialNode, origin, initialState.nodes, initialState.edges) : { node: requestNode, blockingDiagramUrls: undefined }
    const maxAttempts = normalizeRetryAttempts(options.retry?.maxAttempts)
    const baseDelayMs = normalizeBaseDelayMs(options.retry?.baseDelayMs)
    let result: GenerationNodeResult | null = null
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        executionStarted = true
        result = await executor(shot.node, {
          origin,
          blockingDiagramUrls: shot.blockingDiagramUrls,
          ...(otherCanvases && { otherCanvases }),
          nodes: initialState.nodes,
          edges: initialState.edges,
          ...(options.grantId ? { grantId: options.grantId } : {}),
          // 提交幂等键 = 本次 run.id：重试循环内每次 attempt 复用同一个 run.id，
          // electron 侧台账据此认作「同一次意图提交」→ 重试绝不二次下单。新生成 = 新 run.id。
          idempotencyKey: run.id,
          // S2:catalog 任务各阶段回报 → 节点进度(人话已由 narrate 翻好)。
          onProgress: (progress) => {
            target.progress({
              ...progress, runId: run.id,
            })
          },
        })
        break
      } catch (error: unknown) {
        if (isRecoverableTimeoutError(error) || attempt >= maxAttempts || !isRetryableGenerationError(error)) {
          throw error
        }
        target.progress({
          runId: run.id,
          phase: 'retrying',
          // 文案走 narrate 注册表(S2 纪律:展示文案不许散落字面量)。
          message: narrateProgress('retrying', { attempt: attempt + 1, maxAttempts }),
        })
        await waitForRetry(attempt, baseDelayMs)
      }
    }
    if (!result) throw new Error('生成失败')
    target.complete(result)
    if (imageDraft && blockingBridge && result.type === 'image' && result.url) {
      const completed = originDocument(origin)?.nodes.find(node => node.id === id)
      if (completed?.runs?.[0]?.id === run.id && completed.result?.id === result.id) {
        if (imagePlan) {
          try { await deliverBlockingImage(imagePlan, result.url, blockingBridge) }
          catch (error) { toast('站位图已生成并保存在节点。' + (error instanceof Error ? error.message : '请在本场站位中选择采用。'), 'warning') }
        } else toast(blockingNodeImageNotice, 'success')
      }
    }
    // 自动另存（集中设置页开启时）：新生成的图/视频静默复制一份到用户目录。fire-and-forget——不 await
    // （不拖慢生成收尾）、失败不冒泡（best-effort 全在主进程侧，关着/没设目录/失败都静默）。只对新生成，
    // 找回(recoverTaskActions)不触发、避免重复另存。
    if ((result.type === 'image' || result.type === 'video') && (result.url || '').trim()) {
      const title = origin.nodeTitle.trim()
      void getDesktopBridge()
        ?.assets?.autoSave?.({ url: result.url as string, suggestedName: title || undefined })
        .catch(() => undefined)
    }
    recordModelSuccess(initialNode.meta?.modelKey)
    useGenerationQueueStore.getState().markSettled(batchId, id, 'success')
    await persistActiveWorkbenchProjectNow().catch(() => {})
    return result
  } catch (error: unknown) {
    // P 轨遮罩取消：用户主动停的，不进红色错误桶也不算模型失败——回 idle 静静结束。
    // 两条路都要兜：① 轮询 tick 主动抛 ComfyuiTaskCancelledError；② 竞态——点取消瞬间轮询恰好
    // 把 /history 的 interrupted 终态拉回来当失败抛（走查实锤），靠 cancelRequested 登记识别。
    if (isComfyuiTaskCancelledError(error) || isComfyuiCancelRequested(run.id)) {
      target.status('idle')
      // 用户主动停的：不进刹车计数（模型没挂，是人喊停的）。
      useGenerationQueueStore.getState().markSettled(batchId, id, 'cancelled', { countsTowardBrake: false })
      throw isComfyuiTaskCancelledError(error) ? error : new ComfyuiTaskCancelledError()
    }
    // 可找回超时：上游可能仍在跑/已出片 → 落 recoverable（不进红色错误桶），给「重新拉取」入口。
    // taskId 已在 run 记录里持久化，recover 动作从节点重建续查（重启后也能拉）。
    // 健康记账也不算失败——上游没有明确判死。
    if (isRecoverableTimeoutError(error)) {
      target.status('recoverable', error.message)
      // 上游没有明确判死（可能仍在跑/已出片）→ 健康记账不算失败，刹车也不该算。
      useGenerationQueueStore.getState().markSettled(batchId, id, 'error', {
        error: error.message,
        countsTowardBrake: false,
      })
      throw error
    }
    const modelFailure = executionStarted && !(error instanceof ShotReferenceError)
    if (modelFailure) recordModelFailure(initialNode.meta?.modelKey)
    // Store the RAW message; the UI (NodeErrorReport) runs classifyGenerationError
    // to show a human reason + hint + the raw detail. Keeping node.error a plain
    // string avoids a persisted-shape migration for existing project files.
    const rawMessage = error instanceof Error && error.message ? error.message : '生成失败'
    target.status('error', rawMessage)
    // 真执行失败 → 计入刹车（连续 3 个即暂停队列，防上游整体挂掉时把剩下的额度一路烧完）。
    useGenerationQueueStore.getState().markSettled(batchId, id, 'error', { error: rawMessage, countsTowardBrake: modelFailure })
    throw error
  } finally {
    liveNodeRuns.delete(run.id)
    clearComfyuiCancel(run.id)
    // 单发路径的批次由本函数自建，也由本函数收尾（批量路径归 runGenerationNodesByPlan 收）。
    if (ownsBatch) useGenerationQueueStore.getState().finishBatch(batchId)
  }
}

export type RunGenerationNodesBatchOptions = RunGenerationNodeOptions & {
  /** Maximum concurrent runs. Defaults to 6（用户拍板：同一波内尽量并行，框选 6 个镜头能一起跑，
   *  不再一个一个来）。有依赖的镜头仍按波次串行（锚先于镜头），这只调「同波内同时几个」。上限 8。 */
  concurrency?: number
  /** Called whenever a node finishes (success or failure) so the UI can update progress. */
  onNodeResult?: (
    event: { ok: true; nodeId: string; result: GenerationNodeResult } | { ok: false; nodeId: string; error: Error },
  ) => void
}

export type RunGenerationNodesBatchResult = {
  batchId?: string
  totalCount: number
  successes: Array<{ nodeId: string; result: GenerationNodeResult }>
  failures: Array<{ nodeId: string; error: Error }>
}

function normalizeConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 6
  return Math.max(1, Math.min(8, Math.floor(value)))
}

/**
 * Run a batch of generation nodes with bounded concurrency. Each node
 * goes through the same retry/failure semantics as `runGenerationNode`,
 * so callers can still display a per-node retry button if a run fails.
 * This is the runtime used by the storyboard demo's "全部生成" action.
 */
export async function runGenerationNodesBatch(
  nodeIds: readonly string[],
  options: RunGenerationNodesBatchOptions = {},
): Promise<RunGenerationNodesBatchResult> {
  const queue = nodeIds
    .map((value) => String(value || '').trim())
    .filter((value, index, array) => Boolean(value) && array.indexOf(value) === index)
  const origin = options.origin ?? captureGenerationOrigin('')
  const concurrency = normalizeConcurrency(options.concurrency)
  const successes: RunGenerationNodesBatchResult['successes'] = []
  const failures: RunGenerationNodesBatchResult['failures'] = []
  let cursor = 0

  async function worker(): Promise<void> {
    while (cursor < queue.length) {
      // 闸一：批次被整体取消 → 跳出；被连续失败刹车暂停 → 在此挂起，等用户「继续」或「全部取消」。
      // 不传 batchId 时恒 'go'，退化回接队列前的行为。
      if ((await waitForQueueGate(options.batchId)) === 'stop') break
      if (cursor >= queue.length) break
      const nextIndex = cursor
      cursor += 1
      const nodeId = queue[nextIndex]
      // 闸二：这一个被单独取消了 → 直接跳过。**零 vendor 调用零扣费**，这就是「取消不产生费用」的兑现处。
      if (isEntryCancelled(options.batchId, nodeId)) continue
      try {
        const result = await runBatchShot(origin,nodeId,() => {
          if (isEntryCancelled(options.batchId,nodeId)) throw new Error('本节点已取消。')
          return runGenerationNode(nodeId, {
            origin,
            executor: options.executor,
            retry: options.retry,
            ...(options.grantId ? { grantId: options.grantId } : {}),
            ...(options.batchId ? { batchId: options.batchId } : {}),
          })
        })
        if (options.batchId && useGenerationQueueStore.getState().entries.some(entry => entry.batchId === options.batchId && entry.nodeId === nodeId && entry.state === 'queued'))
          useGenerationQueueStore.getState().markSettled(options.batchId,nodeId,'success')
        successes.push({ nodeId, result })
        options.onNodeResult?.({ ok: true, nodeId, result })
      } catch (error: unknown) {
        if (isEntryCancelled(options.batchId,nodeId)) continue
        const normalizedError = error instanceof Error ? error : new Error(String(error))
        if (options.batchId && useGenerationQueueStore.getState().entries.some(entry => entry.batchId === options.batchId && entry.nodeId === nodeId && entry.state === 'queued'))
          useGenerationQueueStore.getState().markSettled(options.batchId,nodeId,'error',{error:normalizedError.message,countsTowardBrake:false})
        failures.push({ nodeId, error: normalizedError })
        options.onNodeResult?.({ ok: false, nodeId, error: normalizedError })
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
  await Promise.all(workers)
  return { totalCount: queue.length, successes, failures }
}

/**
 * 按拓扑波次执行批量生成(harness S2b,替代平铺 FIFO 的入口):
 * - 波内并行(沿用 runGenerationNodesBatch 的并发池/重试语义);
 * - 波间串行:依赖节点等到上游真完成才开跑——参考图不再"没出来就裸跑";
 * - blocked(上游缺果/环)与"上游本批失败"的下游 → **显式失败**,人话原因,可单独重试。
 */
export async function runGenerationNodesByPlan(
  plan: DependencyWavePlan,
  options: RunGenerationNodesBatchOptions = {},
): Promise<RunGenerationNodesBatchResult> {
  const successes: RunGenerationNodesBatchResult['successes'] = []
  const failures: RunGenerationNodesBatchResult['failures'] = []
  // 整批一次登记（含后续波次 + 被拦下的）——「排队可见」的全部秘密：等 worker 空位的、等上游的，
  // 从这一刻起就在任务中心里有名有姓，而不是像以前那样在 store 里still idle、看着像没被选中。
  const origin = options.origin ?? captureGenerationOrigin('')
  const batchId = useGenerationQueueStore
    .getState()
    .enqueueBatch([...plan.waves, plan.blocked.map((blocked) => blocked.nodeId)], origin)
  const runOptions: RunGenerationNodesBatchOptions = { ...options, batchId, origin }
  const failNode = (nodeId: string, message: string) => {
    const error = new Error(message)
    const node = originDocument(origin)?.nodes.find(item => item.id === nodeId)
    if (node) generationRunTarget(origin, nodeId, node.runs?.[0]?.id).status('error', message)
    // 「上游缺果/成环」与「上游本批失败的连带」都不是模型挂了 → 不进刹车计数，否则一个上游失败
    // 会把下游连锁标失败、瞬间凑满 3 个，误停整条队列。
    useGenerationQueueStore.getState().markSettled(batchId, nodeId, 'error', { error: message, countsTowardBrake: false })
    failures.push({ nodeId, error })
    options.onNodeResult?.({ ok: false, nodeId, error })
  }
  for (const blocked of plan.blocked) failNode(blocked.nodeId, blocked.detail)

  const plannedIds = new Set(plan.waves.flat())
  const internalDeps = new Map<string, string[]>()
  for (const edge of plan.edgesUsed) {
    if (!plannedIds.has(edge.source) || !plannedIds.has(edge.target)) continue
    internalDeps.set(edge.target, [...(internalDeps.get(edge.target) ?? []), edge.source])
  }

  const failedIds = new Set(plan.blocked.map((blocked) => blocked.nodeId))
  for (const wave of plan.waves) {
    // 上游本批失败 → 下游显式失败(不裸跑、不死等),其余照常并行。
    const runnable: string[] = []
    for (const nodeId of wave) {
      const failedDep = (internalDeps.get(nodeId) ?? []).find((dep) => failedIds.has(dep))
      if (failedDep) {
        failedIds.add(nodeId)
        const depTitle =
          originDocument(origin)?.nodes.find((node) => node.id === failedDep)?.title || failedDep
        failNode(nodeId, `上游「${depTitle}」本批生成失败,本节点未执行`)
      } else {
        runnable.push(nodeId)
      }
    }
    if (runnable.length === 0) continue
    const result = await runGenerationNodesBatch(runnable, runOptions)
    successes.push(...result.successes)
    for (const failure of result.failures) {
      failedIds.add(failure.nodeId)
      failures.push(failure)
    }
  }
  // 收尾：批次落终态（面板据此归入「已完成」+ 触发失焦提醒），并修剪历史条目保持内存有界。
  useGenerationQueueStore.getState().finishBatch(batchId)
  return { batchId, totalCount: plan.waves.flat().length + plan.blocked.length, successes, failures }
}

/**
 * 单节点生成/重试/生成变体的轻确认 + 铸令牌 + 跑（付费守卫，务实纵深 A1）。
 * rerun=true 是「基于此生成变体」：先复制出新节点再绑令牌跑；普通重新生成走 regenerateNodeInPlace。
 */
export async function confirmAndRunNode(nodeId: string, opts: { rerun?: boolean; origin?: GenerationOrigin; expectedRunId?: string; priceTicket?: string } = {}): Promise<void> {
  const origin = opts.origin ?? captureGenerationOrigin('')
  const state = originDocument(origin)
  const requestedNode = state?.nodes.find(node => node.id === nodeId)
  if (!state || !requestedNode || (opts.expectedRunId && requestedNode.runs?.[0]?.id !== opts.expectedRunId)) return
  if (isRetiredCanvasKind(requestedNode.kind)) return
  if (!opts.rerun && requestedNode?.meta?.shotBlockingPending) {
    const { confirmAndRunPlan } = await import('../components/batchPlanPreview')
    return confirmAndRunPlan(buildDependencyWaves([nodeId], state), {
      origin, ...(opts.expectedRunId && { expectedRuns: new Map([[nodeId, opts.expectedRunId]]) }),
    })
  }
  if (isDepthVideoNode(requestedNode)) {
    if (isOriginActive(origin)) {
      try { await runDepthVideoNode(nodeId) } catch { /* 错误已落节点 */ }
    }
    return
  }
  let runId = nodeId
  if (opts.rerun) {
    if (!isOriginActive(origin)) return
    const dup = useGenerationCanvasStore.getState().duplicateNodeForRegeneration(nodeId)
    if (!dup) return
    runId = dup.id
  }
  let grantId: string
  try {
    grantId = opts.priceTicket ? await mintSpendGrant([runId], 1, opts.priceTicket) : await mintSpendGrant([runId])
  } catch (error) {
    toast(
      error instanceof Error && error.message
        ? error.message
        : i18n.t('generationCommon.batchPlan.authorizationFailed'),
      'error',
    )
    return
  }
  try {
    if (opts.expectedRunId && originDocument(origin)?.nodes.find(node => node.id === nodeId)?.runs?.[0]?.id !== opts.expectedRunId) return
    await runGenerationNode(runId, { grantId, origin })
  } catch {
    // 失败已记在节点上（卡片渲染人话错误），这里不再弹。
  }
}

/**
 * 同一镜头 ×N 变体连发（2026-07-29 批量体检 C，样张拍板）：一次轻确认按 N 张报成本，
 * 随后逐次铸令牌+跑。**串行**——同节点的进度/状态是单通道，并发会互踩；N≤4 体感可接受。
 * 出图走 addNodeResult 既有堆叠（新图设主图、旧图进历史里挑）。中途失败即停：
 * 剩余次数不再扣费（对坏通道不连烧；失败原因已落节点卡片），已出的变体保留。
 */
export async function confirmAndRunNodeVariants(
  nodeId: string,
  count: number,
  options: RunGenerationNodeOptions & { priceTicket?: string } = {},
): Promise<void> {
  const id = String(nodeId || '').trim()
  if (!id) return
  const total = Math.max(1, Math.min(8, Math.floor(count)))
  const origin = options.origin ?? captureGenerationOrigin('')
  for (let index = 0; index < total; index += 1) {
    if (!originDocument(origin)?.nodes.some(node => node.id === id && !isRetiredCanvasKind(node.kind))) return
    let grantId: string
    try {
      grantId = options.priceTicket ? await mintSpendGrant([id], 1, options.priceTicket) : await mintSpendGrant([id])
    } catch (error) {
      toast(
        error instanceof Error && error.message
          ? error.message
          : i18n.t('generationCommon.batchPlan.authorizationFailed'),
        'error',
      )
      return
    }
    try {
      const result = await runGenerationNode(id, { ...options, grantId, origin })
      if (isOriginActive(origin)) useWorkbenchStore.getState().reconcileTimelineForUpdatedNodes(id, result)
    } catch {
      return // 失败已落节点卡片（人话错误）；停发剩余变体
    }
  }
}

export async function rerunGenerationNodeAsNewNode(
  nodeId: string,
  options: RunGenerationNodeOptions = {},
): Promise<GenerationNodeResult> {
  const state = useGenerationCanvasStore.getState()
  const source = state.nodes.find(node => node.id === nodeId)
  if (source && isRetiredCanvasKind(source.kind)) {
    throw new Error(i18n.t('generationCommon.composer.unsupportedKind', { kind: source.title }))
  }
  const duplicatedNode = state.duplicateNodeForRegeneration(nodeId)
  if (!duplicatedNode) throw new Error('node not found')
  return runGenerationNode(duplicatedNode.id, options)
}

/**
 * In-place 重生成（C0）：同节点重出 —— **不 duplicate、不换 id、不动 shotIndex**。
 * `runGenerationNode` 本就原地（addNodeResult 把新 result 设为 node.result、旧的进 history），
 * 这里加「轻确认 + 铸令牌（不绕付费闸）+ 完成后回填时间轴」。产物贴回原节点后，
 * 时间轴里引用该节点的 clip 走回填闸（位置不变、URL providerUrl 优先、trim 越界夹取）。
 * 与「基于此生成变体」(confirmAndRunNode{rerun} / rerunGenerationNodeAsNewNode = duplicate) 分流，
 * 别共用一个口子（一个改这一镜、一个长出新镜）。
 */
export async function regenerateNodeInPlace(nodeId: string, priceTicket?: string): Promise<void> {
  const id = String(nodeId || '').trim()
  if (!id) return
  const requestedNode = useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)
  if (!requestedNode || isRetiredCanvasKind(requestedNode.kind)) return
  if (isDepthVideoNode(requestedNode)) {
    try { await runDepthVideoNode(id) } catch { /* 错误已落节点 */ }
    return
  }
  const origin = captureGenerationOrigin(requestedNode?.title || '')
  let grantId: string
  try {
    grantId = priceTicket ? await mintSpendGrant([id], 1, priceTicket) : await mintSpendGrant([id])
  } catch (error) {
    toast(
      error instanceof Error && error.message
        ? error.message
        : i18n.t('generationCommon.batchPlan.authorizationFailed'),
      'error',
    )
    return
  }
  try {
    const result = await runGenerationNode(id, { grantId, origin })
    if (isOriginActive(origin)) useWorkbenchStore.getState().reconcileTimelineForUpdatedNodes(id, result)
  } catch {
    // 失败已记在节点卡片（人话错误），不再弹。
  }
}

export function canRunGenerationNode(
  node: GenerationCanvasNode | Pick<GenerationCanvasNode, 'kind'> | null | undefined,
  context: GenerationRunContext = {},
): boolean {
  if (!node) return false
  if ('id' in node && needsElevenLabsClone(node, context.nodes || [node], context.edges || [])) return false
  if ('meta' in node && isDepthVideoNode(node as GenerationCanvasNode)) return true
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind === 'image') {
    // L3 护栏：档案当前模式是「图生图」(image_edit) 且声明了参考槽、却一张参考都递不进来 → 不可生成
    // （对齐视频节点既有护栏；composer 给「图生图需要参考图」文案）。此前 image 恒 true，空参考的
    // 图生图会被静默当纯文生发出去（模板丢空键）——「图生图不按原图」体感来源之一。
    // 纯文生图模式 / 无档案模型照旧恒可生成（后者由 runtime 的 image_edit 闸兜底诚实拒发）；
    // 连了线但源未生成不在此禁——composer 的「备齐参考」波次接管。
    if (!('id' in node) || !node.id) return true
    const meta = node.meta || {}
    const imageArchetype = resolveTaskArchetype(meta)
    const imageMode = imageArchetype ? currentArchetypeMode(imageArchetype, meta) : null
    if (!imageMode || imageMode.transportTaskKind !== 'image_edit' || (imageMode.slots || []).length === 0) return true
    const references = resolveGenerationReferences(node, context)
    return Boolean(
      references.referenceImages.length > 0 ||
      references.firstFrameUrl ||
      (imageArchetype && hasArchetypeArrayReferences(meta, imageArchetype)),
    )
  }
  // C5: 文本节点只要选了文本模型就能生成；prompt 缺失由 buildCatalogTaskRequest 兜底报错。
  if (executionKind === 'text') return true
  // 声音：配音(台词缺失下游兜底，同 text 可生成)；转写需先有音频参考(audio_ref 槽)。
  if (executionKind === 'audio') {
    if (!('meta' in node)) return true
    const meta = node.meta || {}
    const audioArchetype = resolveTaskArchetype(meta)
    const mode = audioArchetype ? currentArchetypeMode(audioArchetype, meta) : null
    if (mode?.slots.some(slot => slot.kind === 'video_ref' && slot.min > 0)) {
      return Boolean(('id' in node && resolveGenerationReferences(node, context).referenceVideos.length > 0) ||
        (audioArchetype && hasArchetypeArrayReferences(meta, audioArchetype)))
    }
    const needsAudioRef = (mode?.slots || []).some((slot) => slot.kind === 'audio_ref')
    if (!needsAudioRef) return true
    return Boolean(('id' in node && resolveGenerationReferences(node, context).referenceAudios.length > 0) || (audioArchetype && hasArchetypeArrayReferences(meta, audioArchetype)))
  }
  if (executionKind !== 'video') return false
  if (!('id' in node) || !node.id) return false
  const meta = node.meta || {}
  // The video request resolves saved project-card inputs before submission, including prompts with no graph edges.
  if (node.prompt?.includes('@[asset:') && (meta.verifyVideoCardMentions === true || hasVideoCardMentions(node.prompt))) return true
  if (hasBoundVideoAssetMentions(node.prompt ?? '', meta.videoAssetBindings)) return true
  const archetype = resolveTaskArchetype(meta)
  // 当前模式无参考槽 = 纯文生视频（t2v）→ 只要 prompt 即可生成，同 text/image 节点（prompt 缺失下游兜底）。
  // 不能因「video 一律要首帧」把 t2v 的生成按钮锁死——栽过：RunningHub Seedance 默认 text 模式（slots:[]）
  // 按钮被置灰、误提示"需要首帧"，用户根本点不了文生视频（2026-06-30 用户反馈）。apimart/kie Seedance 同病，
  // 只是用户多从图片边起步才没暴露。根因 = 此判定原本不分模式，一律要参考。
  const mode = archetype ? currentArchetypeMode(archetype, meta) : null
  if (mode && (mode.slots || []).every(slot => slot.min === 0)) return true
  if (mode?.slots.some(slot => slot.kind === 'image_ref') &&
      videoPromptReferenceMedia(node.prompt ?? '').some(row => row.kind === 'image')) return true
  // 有参考槽的模式（i2v/首尾帧/全能参考 omni）→ 需至少一个参考。omni 靠参考数组（referenceImageUrls 等），
  // 单看 resolveGenerationReferences 看不到 → 补一条档案数组判断（否则已放参考的 omni 被误判不可生成）。
  const references = resolveGenerationReferences(node, context)
  return Boolean(
    references.firstFrameUrl ||
    references.lastFrameUrl ||
    references.connectedDiagramUrls?.length ||
    references.referenceImages.length > 0 ||
    (mode?.slots.some(slot => slot.kind === 'source_video') && (references.referenceVideos.length > 0 || meta.sourceVideoUrl)) ||
    (archetype && hasArchetypeArrayReferences(meta, archetype)),
  )
}
