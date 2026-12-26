import { canvasResultId, canvasRunId, inspectGenerationDelivery } from '../shared/canvasGenerationDelivery'
import { generationTaskRequest } from '../shared/generationTaskTool'
import { isTaskQueryFailure } from '../shared/canvasImageReceipt'
import type { CanvasSnapshot } from './canvasGraph'
import { canvasPromptVersion } from './canvasReadView'
import type { ProjectGateway } from './gateway'
import { deliverSavedGeneration, readGenerationDelivery, saveGenerationDelivery, type GenerationDeliveryRecord } from './generationDeliveries'
import { generationResults, setNodeStatusInSnapshot, type FetchTaskResultFn, type TaskResultLike } from './generationTaskResults'

// Shared by live polling, the assistant and the node's recover button. Only a
// completed provider result can enter delivery. A check cannot create a job.
export const activeGenerationTasks = new Set<string>()

export function interruptedQuery(result: TaskResultLike): boolean {
  const raw = result.raw as { retryable?: boolean } | undefined
  return result.status === 'failed' && (raw?.retryable === true || isTaskQueryFailure({ status: result.status, raw }))
}

export function acceptedTaskReceipt(record: GenerationDeliveryRecord, status = 'generation_unknown') {
  return {
    nodeId: record.nodeId, targetCanvasId: record.canvasId, taskId: record.id, status, assets: [],
    delivery: { id: record.id, status: record.status },
    instruction: '原订单已受理。用 oxlyc_generation_task 和 taskId 查询原任务，不要重复生成。',
  }
}

export async function markAcceptedTask(record: GenerationDeliveryRecord, gateway: ProjectGateway, status?: string) {
  try {
    const current = await gateway.readDoc(record.canvasId)
    const node = current.nodes.find(item => item.id === record.nodeId)
    if ((current.capabilityCanvasId || 'legacy') === record.canvasId && !node?.locked &&
        node?.meta?.capabilityGenerationId === record.id && canvasRunId(node.runs) === record.id &&
        canvasResultId(node.result) === record.expectedResultId &&
        (!record.promptVersion || canvasPromptVersion(node.prompt ?? '') === record.promptVersion)) {
      const next = setNodeStatusInSnapshot(current, node.id, 'recoverable', '已受理原订单，可继续找回结果，请勿重复生成。')
      await gateway.apply(next, current, record.canvasId)
    }
  } catch { /* The durable provider receipt survives a stopped turn or a canvas switch. */ }
  return acceptedTaskReceipt(record, status)
}

type TaskRequest = ReturnType<typeof generationTaskRequest.parse>
type Scope = { projectId: string; canvasId: string; gateway: ProjectGateway; fetchTaskResult?: FetchTaskResultFn }
const validNodeId = (id: unknown) => typeof id === 'string' && !!id && id.length <= 200 && !/[\\/\p{Cc}]/u.test(id)

function scopedDelivery(scope: Scope, request: TaskRequest, snapshot: CanvasSnapshot): GenerationDeliveryRecord {
  const node = request.nodeId && snapshot.nodes.find(item => item.id === request.nodeId)
  const id = request.taskId ?? (node && node.meta?.capabilityGenerationId)
  if (!id || typeof id !== 'string') throw new Error('此节点没有可核对的助手生成任务。')
  let record: GenerationDeliveryRecord
  try {
    record = readGenerationDelivery(scope.projectId, id)
  } catch {
    throw new Error('找不到当前画布的生成记录，请核对原任务编号。')
  }
  if (record.canvasId !== scope.canvasId || (request.nodeId && request.nodeId !== record.nodeId)
      || !Array.isArray(record.results) || !validNodeId(record.nodeId)) {
    throw new Error('找不到当前画布和目标节点对应的生成记录。')
  }
  return record
}

function taskView(record: GenerationDeliveryRecord, snapshot: CanvasSnapshot, queryAvailable: boolean) {
  const node = snapshot.nodes.find(item => item.id === record.nodeId)
  const view = (status: string, message: string, actions: TaskRequest['action'][] = [], reason?: string) => ({
    taskId: record.id, targetCanvasId: record.canvasId, nodeId: record.nodeId,
    status, actions, message, ...(reason && { reason }),
    resultCount: record.results.length,
    resultIds: record.results.slice(0, 32).map(result => result.id)
      .filter((id, index) => id === `${record.id}-${index + 1}` && id !== record.providerTask?.id),
    ...(record.results.length > 32 && { truncated: true }),
    ...(status === 'delivered' && { nodeIds: record.receipt?.nodeIds?.slice(0, 32).filter(validNodeId) }),
  })
  if (record.status === 'delivered') {
    try {
      if (inspectGenerationDelivery(snapshot, record)) return view('delivered', '已核对原节点或历史记录中的生成结果。')
    } catch { /* The receipt remains final even after a later edit or deletion. */ }
    return view('previously_delivered', '原任务已交付，当前画布已变化。不会再次写入。')
  }
  if (record.error && !record.results.length) return view('failed', '原任务已失败，没有可补交的结果。', [], 'provider_failed')
  if (activeGenerationTasks.has(record.id)) return view('running', '正在处理原任务，请稍后查看。', ['status'])
  if (!node) return view('blocked', '原节点已删除，未另建节点或覆盖其他作品。', [], 'node_missing')
  if (record.results.length) {
    try {
      if (inspectGenerationDelivery(snapshot, record)) {
        return view('delivery_pending', '已在画布找到原结果，仅需核对交付回执。', ['deliver'])
      }
    } catch {
      if (!node.locked) return view('blocked', '原节点或任务已变化，已保留生成结果。', [], 'target_changed')
    }
  }
  if (node.locked) return view('blocked', '原节点已锁定，解锁后可再查询。', ['status'], 'node_locked')
  if (node.meta?.capabilityGenerationId !== record.id || canvasRunId(node.runs) !== record.expectedRunId ||
      canvasResultId(node.result) !== record.expectedResultId ||
      (record.promptVersion && canvasPromptVersion(node.prompt ?? '') !== record.promptVersion)) {
    return view('blocked', '原节点、提示词或结果已变化，未覆盖新内容。', [], 'target_changed')
  }
  if (record.results.length) return view('delivery_pending', '已生成并保存，可补交至原节点。', ['deliver'])
  if (!record.providerTask) return view('unknown', '没有可核对的原订单编号，请检查原任务，勿重复生成。', [], 'no_provider_task')
  if (!queryAvailable || !record.providerTask.intent) {
    return view('unknown', '当前无法续查此订单，请核对原任务。', [], 'query_unavailable')
  }
  return view('accepted', '原订单已受理，可继续查询进度。', ['check'])
}

async function checkProvider(record: GenerationDeliveryRecord, snapshot: CanvasSnapshot, fetch: FetchTaskResultFn) {
  const task = record.providerTask!
  const node = snapshot.nodes.find(item => item.id === record.nodeId)!
  let result: TaskResultLike
  try {
    const reply = await fetch({
      projectId: record.projectId, nodeId: node.id, taskId: task.id, taskKind: task.kind,
      vendor: record.vendor, modelKey: record.modelKey, prompt: task.prompt,
      ...(record.shotBlocking4kDelivery && { shotBlocking4kDelivery: true }),
      ...(snapshot.capabilitySceneName && { sceneName: snapshot.capabilitySceneName, nodeTitle: node.title, deferAssetLocalization: false }),
    })
    result = reply.result
    if ((reply.vendor && reply.vendor !== record.vendor) || (result.id && result.id !== task.id) ||
        (result.kind && result.kind !== task.kind) || interruptedQuery(result)) return 'unavailable'
  } catch {
    return 'unavailable'
  }
  // Never roll back a newer receipt, including one reconciled by another host.
  const latest = readGenerationDelivery(record.projectId, record.id)
  if (latest.status !== 'generating' || latest.error || latest.results.length ||
      latest.updatedAt !== record.updatedAt || latest.providerTask?.id !== task.id) return 'changed'
  if (result.status === 'failed') {
    saveGenerationDelivery({ ...record, error: '供应商确认原任务失败。', updatedAt: Date.now() })
  } else if (result.status === 'succeeded') {
    const results = generationResults({ ...result, id: task.id }, record, task.prompt, task.intent!)
    if (!results.length) return 'unavailable'
    saveGenerationDelivery({ ...record, results, status: 'pending', updatedAt: Date.now() })
  } else {
    return 'running'
  }
}

/** The caller supplies the trusted gateway and project. Never accept vendor,
 * prompt, task query parameters or a destination canvas from the agent. */
export async function generationTask(scope: Scope, input: Record<string, unknown>) {
  const request = generationTaskRequest.parse(input)
  const read = async () => {
    const snapshot = await scope.gateway.readDoc(scope.canvasId)
    if ((snapshot.capabilityCanvasId || 'legacy') !== scope.canvasId) throw new Error('当前画布已切换，请在原画布查看任务。')
    return snapshot
  }
  const before = await read()
  const record = scopedDelivery(scope, request, before)
  const current = taskView(record, before, !!scope.fetchTaskResult)
  if (request.action === 'status' || !current.actions.includes(request.action)) return current
  activeGenerationTasks.add(record.id)
  let checked
  try {
    if (request.action === 'check') checked = await checkProvider(record, before, scope.fetchTaskResult!)
    else await deliverSavedGeneration(record, scope.gateway)
  } finally {
    activeGenerationTasks.delete(record.id)
  }
  const after = await read()
  const latest = scopedDelivery(scope, request, after)
  const receipt = taskView(latest, after, !!scope.fetchTaskResult)
  if (request.action === 'deliver' && receipt.status === 'delivery_pending') {
    return { ...receipt, reason: 'delivery_unconfirmed', message: '还未收到画布交付确认。结果已保存，可稍后补交。' }
  }
  if (receipt.status === 'accepted' && checked === 'unavailable') {
    return { ...receipt, status: 'unknown', reason: 'query_unavailable', message: '本次未查到原订单结果，可稍后续查，勿重复生成。' }
  }
  if (receipt.status === 'accepted' && checked === 'running') {
    return { ...receipt, status: 'running', message: '原订单仍在处理中，可稍后续查。' }
  }
  return receipt
}

/** A public read may inspect only a receipt tied to this project's current canvas.
 * No provider handle or supplier input enters the returned view. */
export async function localGenerationStatus(projectId: string, gateway: ProjectGateway, params: Record<string, unknown>) {
  const request = generationTaskRequest.parse({ action: 'status', taskId: params.taskId, nodeId: params.nodeId })
  const snapshot = await gateway.readDoc()
  const canvasId = snapshot.capabilityCanvasId || 'legacy'
  const record = scopedDelivery({ projectId, gateway, canvasId }, request, snapshot)
  const { actions, ...view } = taskView(record, snapshot, true)
  return { ...view, source: 'local', ...(actions.length && {
    instruction: actions.includes('status') ? '稍后再核对本地记录。' : '请在原画布助手中续查或补交原任务，勿重复生成。',
  }) }
}
