import { fetchWorkbenchTaskResultByVendor, mintSpendGrant, type TaskResultDto } from '../../api/taskApi'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { getActiveWorkbenchProjectId, persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import { localizeRemoteResultUrl } from './resultAssetLocalization'
import { captureGenerationOrigin, generationRunTarget, isOriginActive } from './generationOwner'
import { liveNodeRuns } from '../store/liveNodeRuns'
import { waitForCatalogTaskResult } from './catalogTaskActions'
import { clearComfyuiCancel, isComfyuiCancelRequested } from './comfyuiTaskControl'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { asTrimmedString, plannedGenerationMedium, resolveTaskKind, selectedModelKey, selectedVendor } from './catalogTaskResolve'
import { normalizeCatalogTaskResult } from './catalogTaskResultParse'
import i18n from '../../../i18n'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { isTaskQueryFailure } from '../../../../electron/shared/canvasImageReceipt'
import { doubaoConfirmationGrantKey, doubaoMediaPauseReason } from '../../../../electron/shared/doubaoMediaPause'
import { useToastStore } from '../../../ui/toast'
import { doubaoAspectRecovery } from '../store/doubaoAspectRecovery'
import { isDoubaoMediaVendor, type DoubaoVideoReview } from '../../../desktop/nativeMediaBridgeTypes'

/** 从一个 recoverable 节点重建续查所需的 {taskId, vendor, taskKind, modelKey}（全在节点上，taskId 已落盘）。 */
function buildRecoverPayload(nodeId: string): { taskId: string; vendor: string; taskKind: ReturnType<typeof resolveTaskKind>; prompt: string; modelKey: string; shotBlocking4kDelivery?:true } | null {
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return null
  const query = node.runs?.[0]?.query ?? node.progress?.query
  if (query?.taskId && query.vendor) return { ...query, prompt: node.prompt || '' }
  const taskId = asTrimmedString(node.runs?.[0]?.taskId) || asTrimmedString(node.progress?.taskId)
  const vendor = selectedVendor(node)
  if (!taskId || !vendor) return null
  // 用同一套 reference 解析还原原始 granular kind（image_to_video vs text_to_video…），
  // 让主进程 findTaskMapping 命中与首发同一个 query 桶。
  const references = resolveGenerationReferences(node, { nodes: state.nodes, edges: state.edges })
  return {
    taskId,
    vendor,
    taskKind: resolveTaskKind(node, references),
    prompt: asTrimmedString(node.prompt),
    modelKey: selectedModelKey(node) || '',
  }
}

function currentVideoRequest(nodeId: string) {
  const node = useGenerationCanvasStore.getState().nodes.find(n => n.id === nodeId)
  const run = node?.runs?.[0]
  const query = run?.query
  const origin = captureGenerationOrigin(node?.title || '')
  if (!origin.projectId || !node || node.kind !== 'video' || node.status !== 'recoverable'
    || doubaoMediaPauseReason(node.error) !== 'parameters' || !run?.id || !query?.taskId
    || query.vendor !== 'doubao-native-video' || (run.taskId && run.taskId !== query.taskId)
    || node.meta?.capabilityGenerationId === run.id) throw new Error('原视频任务已变化，请重新查询。')
  return { origin, runId: run.id, target: { nodeId, taskId: query.taskId, projectId: origin.projectId } }
}

export async function reviewDoubaoVideo(nodeId: string): Promise<DoubaoVideoReview> {
  const read = getDesktopBridge()?.nativeMedia?.reviewDoubaoVideo
  if (!read) throw new Error('请重启 Dopi 后核对视频参数。')
  const { target, origin, runId } = currentVideoRequest(nodeId)
  const review = await read(target)
  if (!isOriginActive(origin) || currentVideoRequest(nodeId).runId !== runId || review.taskId !== target.taskId
    || !review.token || !review.text) throw new Error('未能核对原视频任务。')
  return review
}

// The explicit button is the only route to the paid reply. An ordinary
// recovery, scheduled refresh or canvas restore cannot enter this path.
export async function confirmDoubaoVideo(nodeId: string, review: DoubaoVideoReview): Promise<void> {
  const { target, runId, origin } = currentVideoRequest(nodeId)
  const send = getDesktopBridge()?.nativeMedia?.confirmDoubaoVideo
  if (!send || review?.taskId !== target.taskId || !review.token || liveNodeRuns.has(runId))
    throw new Error('视频任务不可确认，请先查询原任务。')
  liveNodeRuns.add(runId, origin)
  try {
    const grantId = await mintSpendGrant([doubaoConfirmationGrantKey(nodeId, target.taskId)], 1)
    const current = currentVideoRequest(nodeId)
    if (!isOriginActive(origin) || current.runId !== runId || current.target.taskId !== target.taskId)
      throw new Error('视频任务已切换，未发送确认。')
    await send({ ...target, token: review.token, grantId })
  } finally {
    liveNodeRuns.delete(runId)
  }
  if (isOriginActive(origin) && useGenerationCanvasStore.getState().nodes.some(n => n.id === nodeId
    && n.runs?.[0]?.id === runId && n.runs[0].query?.taskId === target.taskId && n.status === 'recoverable')) {
    await observeNodeResult(nodeId, true)
  }
}

/**
 * 重新拉取一个超时找回态节点的结果（query，不是 generate → 不铸付费令牌、不弹确认）。
 * 主进程 fetchTaskResult 在内存缓存 miss 时用 {vendor,modelKey,taskKind,taskId} 无状态重建查询，
 * 故重启 App 后仍可拉回。拉取期间节点显示 running（品牌 logo 转圈），出片 addNodeResult 回节点。
 */
export async function recoverNodeResult(nodeId: string): Promise<void> {
  return observeNodeResult(nodeId, false)
}

async function observeNodeResult(nodeId: string, afterConfirmation: boolean): Promise<void> {
  const id = String(nodeId || '').trim()
  if (!id) return
  const savedNode = useGenerationCanvasStore.getState().nodes.find(node => node.id === id)
  const deliveryId = savedNode?.meta?.capabilityGenerationId
  if (typeof deliveryId === 'string' && savedNode?.runs?.[0]?.id === deliveryId) {
    const retry = getDesktopBridge()?.capability?.retryGeneration
    const projectId = getActiveWorkbenchProjectId() || '', canvasId = useProjectCanvasStore.getState().activeCanvasId || ''
    const stillCurrent = () => getActiveWorkbenchProjectId() === projectId && useProjectCanvasStore.getState().activeCanvasId === canvasId
      && useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.runs?.[0]?.id === deliveryId
    if (liveNodeRuns.has(deliveryId)) return
    liveNodeRuns.add(deliveryId, { projectId, canvasId })
    try {
      if (!retry) throw new Error('请重启应用以加载生成结果恢复功能')
      const reply = await retry({ projectId, canvasId, deliveryId })
      if (reply.status === 'failed') {
        if (stillCurrent()) useGenerationCanvasStore.getState().setNodeStatus(id, 'error', reply.error || '原任务生成失败')
        return
      }
      if (reply.status !== 'succeeded') throw new Error(reply.error || '画布交付尚未恢复')
      if (stillCurrent()) await persistActiveWorkbenchProjectNow()
    } catch (error) {
      if (stillCurrent()) useGenerationCanvasStore.getState().setNodeStatus(id, 'recoverable', error instanceof Error ? error.message : String(error))
    } finally {
      liveNodeRuns.delete(deliveryId)
    }
    return
  }
  const payload = buildRecoverPayload(id)
  const store = useGenerationCanvasStore.getState()
  if (!payload) {
    store.setNodeStatus(id, 'error', i18n.t('generationCommon.recoverable.missingTask'))
    return
  }

  const node = store.nodes.find((candidate) => candidate.id === id)
  if (!node) return
  const origin = captureGenerationOrigin(node.title)
  const runId = node.runs?.[0]?.id
  const key = runId || JSON.stringify([origin.projectId, origin.canvasId, id, payload.taskId])
  if (liveNodeRuns.has(key)) return
  liveNodeRuns.add(key, origin, runId ? undefined : plannedGenerationMedium(node))
  const target = generationRunTarget(origin, id, runId)
  const originals = doubaoAspectRecovery(node)
  try {
    // 旧画幅错误只查询本地已完成的任务。保留原错误供文件不可用时重试，不把编辑后的提示词写回旧作品。
    if (originals) {
      const readOriginal = async ({ query, createdAt }: typeof originals.current) => {
        const { vendor, result } = await fetchWorkbenchTaskResultByVendor({ ...query, prompt: '', projectId: origin.projectId,
          sceneName: origin.sceneName, nodeTitle: node.title, nodeId: id })
        if (vendor !== query.vendor || result.id !== query.taskId || result.kind !== query.taskKind ||
            result.status !== 'succeeded' || result.assets.length !== 1 || result.assets[0].type !== 'image' ||
            !result.assets[0].url?.startsWith('oxlyc-local://')) throw new Error('Missing local Doubao image')
        const image = normalizeCatalogTaskResult(result, node)
        return { ...image, model: image.provenance?.modelKey || query.modelKey, createdAt: createdAt || image.createdAt }
      }
      const primary = await readOriginal(originals.current)
      if (originals.older) {
        try {
          primary.batchResults = [await readOriginal(originals.older)]
        } catch {
          useToastStore.getState().push({ type: 'warning', message: i18n.t('generationCommon.recoverable.originalHistoryUnavailable') })
        }
      }
      target.complete(primary)
      return
    }
    target.status('running')
    target.progress({ runId, phase: 'still-generating', message: i18n.t('generationCommon.recoverable.retrievingResult'), taskId: payload.taskId })
    let current: TaskResultDto
    try {
      const { result } = await fetchWorkbenchTaskResultByVendor({ ...payload, projectId: origin.projectId, sceneName: origin.sceneName,
        nodeTitle: node.title, nodeId: id, ...(!afterConfirmation && isDoubaoMediaVendor(payload.vendor) && { resumeDoubao: true }) })
      current = await waitForCatalogTaskResult(payload.vendor, {
        kind: payload.taskKind, prompt: payload.prompt, extras: { nodeId: id, modelKey: payload.modelKey,
          ...(payload.shotBlocking4kDelivery && {shotBlocking4kDelivery:true}) },
      }, result, { origin, idempotencyKey: key, onProgress: progress => target.progress({ ...progress, runId }) })
    } catch (error) {
      if (isComfyuiCancelRequested(key)) return
      const message = error instanceof Error ? error.message : String(error)
      target.status('recoverable', message)
      if (!afterConfirmation && payload.vendor === 'doubao-native-video' && doubaoMediaPauseReason(message) && isOriginActive(origin)
        && useGenerationCanvasStore.getState().nodes.some(n => n.id === id && n.runs?.[0]?.id === runId && n.error === message)) {
        useToastStore.getState().push({ type: 'info', message: i18n.t('generationCommon.recoverable.doubaoChecked') })
      }
      return
    }
    if (isComfyuiCancelRequested(key)) return
    if (isTaskQueryFailure(current)) {
      target.status('recoverable', current.error)
      return
    }
    const normalized = normalizeCatalogTaskResult(current, node)
    const localized = await localizeRemoteResultUrl(normalized, origin.projectId, id, origin)
    target.complete(localized)
    if (localized.type === 'image' && node.meta?.sceneBlockingSceneId && node.meta.sceneBlockingSlot) {
      // A recovered run can predate edits to the plan. Keep its image and let the user adopt it.
      useToastStore.getState().push({ message: '站位图已从原任务找回，可在本场站位中采用。', type: 'success', actionLabel: '查看站位',
        onAction: () => window.dispatchEvent(new CustomEvent('oxlyc:scene-blocking-open', { detail: {
          projectId: origin.projectId, canvasId: origin.canvasId, sceneId: node.meta?.sceneBlockingSceneId, phase: node.meta?.sceneBlockingSlot,
        } })) })
    }
  } catch (error) {
    if (originals) useToastStore.getState().push({ type: 'error', message: i18n.t('generationCommon.recoverable.originalUnavailable') })
    else target.status('error', error instanceof Error ? error.message : String(error))
  } finally {
    clearComfyuiCancel(key)
    liveNodeRuns.delete(key)
    await persistActiveWorkbenchProjectNow().catch(() => {})
  }
}

/** 放弃找回只影响画布，不会向原平台发送取消请求。 */
export function dismissRecoverableNode(nodeId: string): void {
  const id = String(nodeId || '').trim()
  if (!id) return
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(candidate => candidate.id === id)
  if (!node) return
  const vendor = node.runs?.[0]?.query?.vendor || node.progress?.query?.vendor || selectedVendor(node)
  store.setNodeStatus(id, 'error', doubaoAspectRecovery(node)
    ? i18n.t('generationCommon.recoverable.originalDismissed')
    : isDoubaoMediaVendor(vendor) && doubaoMediaPauseReason(node.error)
      ? i18n.t('generationCommon.recoverable.doubaoDismissed') : '已标记为失败：生成超时，未找回结果。可重新生成。')
}
