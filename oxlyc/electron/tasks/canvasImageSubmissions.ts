// Synchronous image providers can take minutes before returning their first response.
// The renderer records this local receipt before submitting and can later query it without resubmitting.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { projectDirById } from '../projects/repository'
import { canvasImageReceiptId, IMAGE_RECEIPT_PREFIX, imageSubmissionOutcomeUnknown, isImageTask, isTaskQueryFailure } from '../shared/canvasImageReceipt'
import type { TaskRequest, TaskResult } from '../runtime'
import { sixhomeShot4kDelivery } from '../shared/sixhomeShot4k'

type Receipt = { vendor: string; nodeId: string; modelKey: string; sceneName: string; nodeTitle: string; result: TaskResult; shotBlocking4kDelivery?: true }
const pending = new Set<string>()

function receiptFile(projectId: string, id: string): string | null {
  const root = projectDirById(projectId)
  return root ? path.join(root, '.oxlyc', 'image-receipts', createHash('sha256').update(id).digest('hex') + '.json') : null
}

export async function recordCanvasImageSubmission(payload: { vendor: string; request: TaskRequest }, run: () => Promise<TaskResult>): Promise<TaskResult> {
  const { request, vendor } = payload
  const extras = request.extras
  if (!isImageTask(request.kind) || !extras?.deferAssetLocalization || !extras.idempotencyKey || !extras.projectId) return run()
  const id = canvasImageReceiptId(String(extras.idempotencyKey))
  const file = receiptFile(String(extras.projectId), id)
  if (!file) throw new Error('找不到图片任务的项目目录')
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Receipt
    // An interrupted submission has an unknown provider outcome. Never submit the same intent again.
    if (saved.result.id === id && saved.result.status === 'running') throw new Error('图片提交回执尚未返回，请找回原任务')
    return saved.result
  }
  const receipt: Receipt = { vendor, nodeId: String(extras.nodeId || ''), sceneName: String(extras.sceneName || ''),
    ...(sixhomeShot4kDelivery(vendor,request) && {shotBlocking4kDelivery:true}),
    nodeTitle: String(extras.nodeTitle || ''), modelKey: String(extras.modelKey || ''),
    result: { id, kind: request.kind, status: 'running', assets: [], raw: null } }
  writeJsonFileAtomic(file, receipt)
  pending.add(file)
  try {
    const result = await run()
    const savedResult = isTaskQueryFailure(result) ? { ...result, status: 'running', error: undefined } : result
    writeJsonFileAtomic(file, { ...receipt, result: { ...savedResult, raw: null } })
    return result
  } catch (error) {
    if (!imageSubmissionOutcomeUnknown(error)) {
      receipt.result = { ...receipt.result, status: 'failed', error: error instanceof Error ? error.message : String(error) }
      writeJsonFileAtomic(file, receipt)
    }
    throw error
  } finally {
    pending.delete(file)
  }
}

export async function queryCanvasImageSubmission(payload: Record<string, unknown>, query: (params: unknown) => Promise<{ vendor: string; result: TaskResult }>) {
  const id = String(payload.taskId || '')
  if (!id.startsWith(IMAGE_RECEIPT_PREFIX)) return query(payload)
  const file = receiptFile(String(payload.projectId || ''), id)
  if (!file || !fs.existsSync(file)) throw new Error('找不到图片提交回执，请检查原项目')
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8')) as Receipt
  const { result, vendor, nodeId, modelKey, sceneName, nodeTitle } = receipt
  if (nodeId !== payload.nodeId) throw new Error('图片回执与节点不匹配')
  if (result.status === 'failed') return { result, vendor }
  if (result.status === 'succeeded') {
    if (vendor !== 'doubao-native-image' || !result.id.startsWith('media-')) return { result, vendor }
    const { absolutePathFromLocalAssetUrl } = await import('../assets/localAssetFile')
    if (result.assets.length && result.assets.every(asset => absolutePathFromLocalAssetUrl(asset.url, String(payload.projectId)))) {
      return { result, vendor }
    }
    // The project copy disappeared. Ask the original local job for its verified output.
  }
  if (result.id === id) {
    if (!pending.has(file)) throw new Error('供应商尚未返回可查询的任务号，请在平台核对该次提交')
    return { result, vendor }
  }
  const {shotBlocking4kDelivery:_callerFlag,...rest}=payload
  const reply = await query({ ...rest, vendor, modelKey, nodeId, sceneName, nodeTitle, taskKind: result.kind, taskId: result.id,
    ...(receipt.shotBlocking4kDelivery && {shotBlocking4kDelivery:true}) })
  if (reply.result.status === 'succeeded' || (reply.result.status === 'failed' && !isTaskQueryFailure(reply.result))) {
    writeJsonFileAtomic(file, { ...receipt, result: { ...reply.result, raw: null } })
  }
  return reply
}
