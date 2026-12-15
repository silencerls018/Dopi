import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { crc32, inflateSync } from 'node:zlib'
import { z } from 'zod'
import { writeJsonFileAtomic } from '../jsonFile'
import { projectDirById } from '../projects/repository'
import { canvasResultId, canvasRunId } from '../shared/canvasGenerationDelivery'
import { assertAdoptedShotHistory, shotBlockingBase } from '../shared/shotBlockingBase'
import { assertShotBlockingDraft } from '../shared/shotBlockingDraft'
import { resolveAttachmentAsset } from './canvasAttachmentReader'
import type { CanvasNode } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { readGenerationDelivery, saveGenerationDelivery } from './generationDeliveries'

const id = z.string().min(1).max(256)
const adoption = z.object({
  projectId: id, targetCanvasId: id, videoId: id, imageNodeId: id, deliveryId: z.string().regex(/^shot-[a-f0-9]{64}$/),
  expectedCurrentRunId: id, expectedCurrentResultId: id.nullable(), confirmed: z.literal(true),
}).strict()

export function shotDeliveryIdFor(projectId: string, canvasId: string, imageId: string, videoId: string) {
  return 'shot-' + createHash('sha256').update(JSON.stringify([projectId, canvasId, imageId, videoId])).digest('hex')
}

function receiptFile(root: string, deliveryId: string) {
  return path.join(root, '.oxlyc', 'generation-deliveries', deliveryId + '.adopted.json')
}

const receiptSchema = z.object({ resultId: id, taskId: id, identity: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
async function adoptionReceipt(file: string) {
  try { return receiptSchema.parse(JSON.parse(await fs.readFile(file, 'utf8'))) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

function isCompletePng(data: Buffer, verifyPixels: boolean) {
  if (data.length < 57 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return false
  let hasImage = false
  const compressed: Buffer[] = []
  for (let i = 8; i + 12 <= data.length;) {
    const size = data.readUInt32BE(i), end = i + 8 + size, type = data.toString('ascii', i + 4, i + 8)
    if (end + 4 > data.length || crc32(data.subarray(i + 4, end)) !== data.readUInt32BE(end)) return false
    if (i === 8 && (type !== 'IHDR' || size !== 13 || !data.readUInt32BE(i + 8) || !data.readUInt32BE(i + 12))) return false
    if (type === 'IDAT' && size > 0) {
      hasImage = true
      if (verifyPixels) compressed.push(data.subarray(i + 8, end))
    }
    if (type === 'IEND') {
      if (!hasImage || size !== 0 || end + 4 !== data.length) return false
      if (verifyPixels) {
        try {
          const width = data.readUInt32BE(16), height = data.readUInt32BE(20)
          const raw = inflateSync(Buffer.concat(compressed), {maxOutputLength: Math.min(256 * 1024 * 1024, height * (width * 8 + 8))})
          if (raw.length < height) return false
        } catch { return false }
      }
      return true
    }
    i = end + 4
  }
  return false
}

async function officialArtifact(root: string, projectId: string, canvasId: string, videoId: string, imageId: string, deliveryId: string, verifyPixels = false) {
  if (deliveryId !== shotDeliveryIdFor(projectId, canvasId, imageId, videoId)) throw new Error('交付编号与指定的项目、场次、镜头或站位节点不符。')
  const record = readGenerationDelivery(projectId, deliveryId)
  const result = record.results[0], task = record.providerTask
  if (record.canvasId !== canvasId || record.nodeId !== imageId || record.requestedNodeId !== imageId ||
      record.blockingForVideoNodeId !== videoId || record.expectedRunId !== deliveryId || !record.signature ||
      !['pending','delivered'].includes(record.status) || record.results.length !== 1 || result?.id !== deliveryId + '-1' ||
      result.type !== 'image' || !result.url || result.downloadStatus === 'failed' || !task?.id || result.taskId !== task.id ||
      !['image_edit','text_to_image'].includes(task.kind) || !record.vendor || !record.modelKey || result.model !== record.modelKey ||
      result.provenance?.provider !== record.vendor || result.provenance.modelKey !== record.modelKey)
    throw new Error('站位图的生成任务、供应商、模型和已落盘交付记录不一致。')
  const file = await resolveAttachmentAsset(result.url, projectId, root)
  const sidecar = file + '.meta'
  if (path.extname(file).toLowerCase() !== '.png' || !(await fs.lstat(sidecar)).isFile())
    throw new Error('站位图缺少正式 PNG 文件或素材归属记录。')
  const owner = JSON.parse(await fs.readFile(sidecar, 'utf8'))
  if (owner.kind !== 'generated' || owner.ownerNodeId !== imageId ||
      (result.providerUrl && owner.originalUrl && result.providerUrl !== owner.originalUrl))
    throw new Error('交付素材不属于指定站位节点。')
  const data = await fs.readFile(file)
  if (!isCompletePng(data,verifyPixels)) throw new Error('正式站位 PNG 不完整，请核对原交付文件。')
  const identity = createHash('sha256').update(JSON.stringify([deliveryId,result.id,result.url,task.id,record.vendor,
    record.modelKey,record.signature])).update(data).digest('hex')
  return { record, result: { ...result, type: 'image' as const, url: result.url, taskId: task.id }, receipt: {resultId: result.id, taskId: task.id, identity} }
}

function assertReceipt(actual: z.infer<typeof receiptSchema>, expected: z.infer<typeof receiptSchema>) {
  if (actual.identity !== expected.identity || actual.taskId !== expected.taskId || actual.resultId !== expected.resultId)
    throw new Error('原交付文件或任务与已确认采用的历史底图不同。')
}

export async function findAdoptedShotBase(projectId: string, canvasId: string, videoId: string, imageId: string) {
  const root = projectDirById(projectId)
  if (!root) return
  const deliveryId = shotDeliveryIdFor(projectId,canvasId,imageId,videoId)
  const receipt = await adoptionReceipt(receiptFile(root,deliveryId))
  if (!receipt) return
  const artifact = await officialArtifact(root,projectId,canvasId,videoId,imageId,deliveryId)
  assertReceipt(receipt,artifact.receipt)
  return { deliveryId, result: artifact.result }
}

export async function validateAdoptedShotBase(projectId: string, canvasId: string, videoId: string, imageId: string, deliveryId: string) {
  if (deliveryId !== shotDeliveryIdFor(projectId,canvasId,imageId,videoId)) throw new Error('站位历史底图的绑定已变化。')
  const adopted = await findAdoptedShotBase(projectId,canvasId,videoId,imageId)
  if (!adopted) throw new Error('站位历史底图没有正式采用回执。')
  return adopted.result
}

export async function resolvedShotBlockingBase(projectId: string, nodes: CanvasNode[], target: CanvasNode, canvasId?: string, references = target.references) {
  const delivery = target.meta?.blockingBaseAdoptedDeliveryId
  if (delivery === undefined) return shotBlockingBase(nodes,target,canvasId,references)
  const source = nodes.find(n => n.id === target.meta?.blockingBaseImageNodeId)
  const videoId = source?.meta?.blockingForVideoNodeId
  if (!canvasId || !source || typeof videoId !== 'string' || typeof delivery !== 'string') throw new Error('站位历史底图的绑定不完整。')
  const proof = await validateAdoptedShotBase(projectId,canvasId,videoId,source.id,delivery)
  return shotBlockingBase(nodes,target,canvasId,references,proof)
}

/** Explicit adoption adds one history entry. The renderer still owns its active run and selected result. */
export async function adoptShotDelivery(gateway: ProjectGateway, input: unknown) {
  const {projectId,targetCanvasId,videoId,imageNodeId,deliveryId,expectedCurrentRunId,expectedCurrentResultId} = adoption.parse(input)
  const root = projectDirById(projectId)
  if (!root) throw new Error('找不到站位图所属项目。')
  const receiptPath = receiptFile(root,deliveryId)
  const prior = await adoptionReceipt(receiptPath)
  const {record,result,receipt} = await officialArtifact(root,projectId,targetCanvasId,videoId,imageNodeId,deliveryId,!prior)
  if (prior) assertReceipt(prior,receipt)
  const before = await gateway.readDoc(targetCanvasId)
  if (before.capabilityCanvasId !== targetCanvasId) throw new Error('目标画布已变化。')
  assertShotBlockingDraft(before.nodes,imageNodeId,videoId)
  const matches = before.nodes.filter(node => node.id === imageNodeId || node.meta?.blockingForVideoNodeId === videoId)
  const image = matches[0]
  if (matches.length !== 1 || image.locked || canvasRunId(image.runs) !== expectedCurrentRunId ||
      canvasResultId(image.result) !== expectedCurrentResultId) throw new Error('站位节点已锁定、绑定不唯一或用户当前运行和结果已变化，请重新核对。')
  if (image.history !== undefined && !Array.isArray(image.history)) throw new Error('当前历史记录无法安全合并。')
  const history = Array.isArray(image.history) ? image.history : []
  const hasEntry = history.some(entry => canvasResultId(entry) === result.id)
  if (hasEntry) assertAdoptedShotHistory(image,result)
  else {
    const next = { ...before, nodes: before.nodes.map(node => node.id === imageNodeId ? {...image,history:[result,...history]} : node) }
    await gateway.apply(next,before,targetCanvasId)
  }
  if (!prior) writeJsonFileAtomic(receiptPath,receipt)
  if (record.status !== 'delivered') saveGenerationDelivery({...record,status:'delivered',updatedAt:Date.now(),error:undefined,
    receipt:{nodeIds:[imageNodeId],resultIds:[result.id]}})
  return { status:'adopted',targetCanvasId,videoId,imageNodeId,deliveryId,resultId:result.id,taskId:result.taskId,changed:!hasEntry || !prior }
}
