import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { projectDirById } from '../projects/repository'
import { auditSixhomeShotOrders } from '../catalog/sixhomeReconcileShot'
import { normalizeSixhomePrompt } from '../catalog/sixhomeTaskIdentity'
import { blockingLineArtPrompt } from '../shared/blockingLineArt'
import { assertShotBlockingDraft, shotBlockingControls } from '../shared/shotBlockingDraft'
import { canvasRunId } from '../shared/canvasGenerationDelivery'
import type { ProjectGateway } from './gateway'
import type { CanvasNode, CanvasSnapshot } from './canvasGraph'
import { shotDeliveryIdFor } from './adoptShotDelivery'
import { generationRequestSignature, listShotDeliveries, readGenerationDelivery, type GenerationDeliveryRecord } from './generationDeliveries'

const shotId = /^shot-[0-9a-f]{64}$/
const id = z.string().min(1).max(256)
const inputSchema = z.object({projectId:id,targetCanvasId:id,videoId:id,imageNodeId:id,deliveryId:z.string().regex(shotId),
  action:z.enum(['inspect','authorize-retry']),confirmed:z.literal(true).optional()}).strict()
export type ShotAudit = {
  lowerTaskId:string; upperTaskId:string; scannedIds:string[]; exactIds:string[]; promptHash:string; lowerDeliveryId:string; upperDeliveryId:string
}
const hash = (value:string) => createHash('sha256').update(value).digest('hex')
const promptHash = (prompt:string) => hash(normalizeSixhomePrompt(prompt))

export function confirmRetryStillUnsubmitted(record: GenerationDeliveryRecord) {
  const {projectId,canvasId,nodeId,blockingForVideoNodeId:videoId,id} = record
  if (!videoId || shotDeliveryIdFor(projectId,canvasId,nodeId,videoId) !== id || record.requestedNodeId !== nodeId ||
      record.expectedRunId !== id || record.expectedResultId !== null || record.vendor !== 'sixhome' ||
      record.status !== 'generating' || record.providerTask || record.results.length || record.receipt || record.error)
    throw new Error('该站位已有任务、结果或其他运行状态，不能按无原单处理。')
  const latest=readGenerationDelivery(projectId,id)
  if (JSON.stringify(latest)!==JSON.stringify(record)) throw new Error('原交付记录已变化，请重新对账。')
  return latest
}

function filename(record: GenerationDeliveryRecord, suffix: string) {
  const root=projectDirById(record.projectId)
  if (!root || !shotId.test(record.id)) throw new Error('无法定位原交付记录。')
  return path.join(root,'.oxlyc','generation-deliveries',record.id+suffix)
}

function loadApproval(record: GenerationDeliveryRecord) {
  const file=filename(record,'.retry-approved.json')
  if (!fs.existsSync(file)) return
  return JSON.parse(fs.readFileSync(file,'utf8')) as {authorizationId:string;original:GenerationDeliveryRecord;audit:ShotAudit}
}

function assertNoMatch(audit: ShotAudit) {
  const ids=audit.scannedIds.map(Number),lo=Number(audit.lowerTaskId),hi=Number(audit.upperTaskId)
  if (audit.exactIds.length || !shotId.test(audit.lowerDeliveryId) || !shotId.test(audit.upperDeliveryId) ||
      !/^[0-9a-f]{64}$/.test(audit.promptHash) || lo<1 || hi<=lo || !ids.includes(hi) || ids.at(-1)!==lo ||
      !ids.every((n,i)=>Number.isSafeInteger(n) && (i===0 || n===ids[i-1]-1))) throw new Error('商户对账有原单或覆盖不足，不能发起另一次请求。')
}

export function authorizeShotRetry(record: GenerationDeliveryRecord, audit: ShotAudit):{authorizationId:string} {
  confirmRetryStillUnsubmitted(record)
  assertNoMatch(audit)
  if (fs.existsSync(filename(record,'.retry-used.json'))) throw new Error('本镜已使用一次补请求机会。')
  const existing=loadApproval(record)
  if (existing) {
    if (JSON.stringify(existing.original)!==JSON.stringify(record) || existing.audit.promptHash!==audit.promptHash ||
        existing.audit.lowerDeliveryId!==audit.lowerDeliveryId || existing.audit.upperDeliveryId!==audit.upperDeliveryId)
      throw new Error('已有批准与当前原单记录不符。')
    return {authorizationId:existing.authorizationId}
  }
  const authorizationId=randomUUID()
  const approval={authorizationId,approvedAt:Date.now(),original:record,audit}
  try {fs.writeFileSync(filename(record,'.retry-approved.json'),JSON.stringify(approval),{flag:'wx'})}
  catch(error) {
    if ((error as NodeJS.ErrnoException).code!=='EEXIST') throw error
    return authorizeShotRetry(record,audit)
  }
  return {authorizationId}
}

export function assertRetryAuthorization(record:GenerationDeliveryRecord,authorizationId:string) {
  confirmRetryStillUnsubmitted(record)
  const approval=loadApproval(record)
  if (!approval || approval.authorizationId!==authorizationId || JSON.stringify(approval.original)!==JSON.stringify(record) ||
      fs.existsSync(filename(record,'.retry-used.json'))) throw new Error('无有效、尚未使用的当前镜头重试授权。')
}

export function claimAuthorizedShotRetry(record: GenerationDeliveryRecord, authorizationId:string, audit: ShotAudit) {
  confirmRetryStillUnsubmitted(record)
  assertNoMatch(audit)
  const saved=loadApproval(record)
  if (!saved || saved.authorizationId!==authorizationId || JSON.stringify(saved.original)!==JSON.stringify(record) ||
      saved.audit.promptHash!==audit.promptHash || saved.audit.lowerDeliveryId!==audit.lowerDeliveryId ||
      saved.audit.upperDeliveryId!==audit.upperDeliveryId || saved.audit.lowerTaskId!==audit.lowerTaskId ||
      saved.audit.upperTaskId!==audit.upperTaskId || Number(audit.scannedIds[0]) < Number(saved.audit.scannedIds[0]))
    throw new Error('本次请求与原站位、账本或已确认的授权不匹配。')
  try {fs.writeFileSync(filename(record,'.retry-used.json'),JSON.stringify({authorizationId,usedAt:Date.now(),audit}),{flag:'wx'})}
  catch(error) { if ((error as NodeJS.ErrnoException).code==='EEXIST') throw new Error('本镜重试机会已使用。', { cause: error }); throw error }
}

function originalImage(snapshot:CanvasSnapshot,record:GenerationDeliveryRecord) {
  if (snapshot.capabilityCanvasId!==record.canvasId) throw new Error('目标场次已变化。')
  assertShotBlockingDraft(snapshot.nodes,record.nodeId,record.blockingForVideoNodeId!)
  const image=snapshot.nodes.find(n=>n.id===record.nodeId)!
  const runs=Array.isArray(image.runs)?image.runs:[]
  if (image.locked || image.result || Array.isArray(image.history) && image.history.length || image.status!=='error' ||
      canvasRunId(runs)!==record.id || !['error','failed'].includes(runs[0]?.status) ||
      runs.some(run=>run?.id!==record.id && ['queued','running','recoverable'].includes(run?.status)) ||
      image.meta?.capabilityGenerationId!==record.id || image.meta?.modelKey!==record.modelKey ||
      image.meta?.modelVendor!==record.vendor || !image.meta?.stagingComposition || image.meta.sceneBlockingSlot ||
      image.meta.blockingBaseImageNodeId || image.meta.shotBlockingReuse || image.references?.length ||
      snapshot.edges.some(edge=>edge.target===image.id) || !image.prompt?.trim())
    throw new Error('仅能核对同镜原始已结束、无已知任务及成图的首张站位图。')
  return image
}

export function assertRetryOriginalFrame(snapshot:CanvasSnapshot,record:GenerationDeliveryRecord) {
  confirmRetryStillUnsubmitted(record)
  return originalImage(snapshot,record)
}

export function originalShotMerchantPrompt(record:GenerationDeliveryRecord,image:CanvasNode) {
  const prompt=image.prompt?.trim()||'', params=shotBlockingControls(image.meta)
  if (!['','text_to_image'].some(kind=>generationRequestSignature({vendor:record.vendor,modelKey:record.modelKey,kind,params},prompt)===record.signature))
    throw new Error('原图稿、参数或模型与首次声明签名不符。')
  return blockingLineArtPrompt(prompt)
}

export async function auditShotClaim(record:GenerationDeliveryRecord,prompt:string,readMerchant= auditSixhomeShotOrders):Promise<ShotAudit> {
  confirmRetryStillUnsubmitted(record)
  const receipts=listShotDeliveries(record.projectId).filter(r=>r.vendor==='sixhome' && r.status==='delivered' &&
    r.blockingForVideoNodeId && r.requestedNodeId===r.nodeId && r.expectedRunId===r.id &&
    r.id===shotDeliveryIdFor(r.projectId,r.canvasId,r.nodeId,r.blockingForVideoNodeId) &&
    r.results.length===1 && r.results[0].id===r.id+'-1' && r.results[0].type==='image' && r.results[0].url &&
    r.results[0].taskId===r.providerTask?.id && r.providerTask?.prompt && r.results[0].provenance?.modelKey===r.modelKey &&
    r.results[0].provenance?.provider===r.vendor)
  const approved=loadApproval(record)
  const lower=approved?receipts.find(r=>r.id===approved.audit.lowerDeliveryId):receipts.filter(r=>r.updatedAt<record.createdAt).sort((a,b)=>b.updatedAt-a.updatedAt)[0]
  const upper=approved?receipts.find(r=>r.id===approved.audit.upperDeliveryId):receipts.filter(r=>r.createdAt>record.createdAt).sort((a,b)=>a.createdAt-b.createdAt)[0]
  if (!lower?.providerTask || !upper?.providerTask || lower.updatedAt>=record.createdAt || upper.createdAt<=record.createdAt ||
      Number(lower.providerTask.id)>=Number(upper.providerTask.id) ||
      receipts.filter(r=>r.providerTask?.id===lower.providerTask?.id || r.providerTask?.id===upper.providerTask?.id).length!==2)
    throw new Error('缺少覆盖首次请求的前后两笔唯一正式商户交付。')
  const audit=await readMerchant({prompt,modelKey:record.modelKey,lowerTaskId:lower.providerTask.id,upperTaskId:upper.providerTask.id,
    lowerPrompt:lower.providerTask.prompt,upperPrompt:upper.providerTask.prompt,lowerModelKey:lower.modelKey,upperModelKey:upper.modelKey})
  return {...audit,lowerDeliveryId:lower.id,upperDeliveryId:upper.id,promptHash:promptHash(prompt)}
}

export async function reconcileShotClaim(gateway:ProjectGateway,params:unknown,readMerchant=auditSixhomeShotOrders) {
  const input=inputSchema.parse(params)
  if (input.action==='authorize-retry' && input.confirmed!==true) throw new Error('重试只在用户已明确接受重复扣费风险后批准。')
  const record=readGenerationDelivery(input.projectId,input.deliveryId)
  if (record.nodeId!==input.imageNodeId || record.canvasId!==input.targetCanvasId || record.blockingForVideoNodeId!==input.videoId)
    throw new Error('原声明与指定场次、镜头和站位节点不符。')
  const initial=assertRetryOriginalFrame(await gateway.readDoc(input.targetCanvasId),record)
  const merchantPrompt=originalShotMerchantPrompt(record,initial)
  const audit=await auditShotClaim(record,merchantPrompt,readMerchant)
  const checked=assertRetryOriginalFrame(await gateway.readDoc(input.targetCanvasId),record)
  if (originalShotMerchantPrompt(record,checked)!==merchantPrompt) throw new Error('核对期间原图稿已变化。')
  const report={deliveryId:record.id,lowerTaskId:audit.lowerTaskId,upperTaskId:audit.upperTaskId,latestTaskId:audit.scannedIds[0],
    checked:audit.scannedIds.length,exactIds:audit.exactIds,originalCreatedAt:record.createdAt}
  if (input.action==='inspect') return {...report,status:audit.exactIds.length?'merchant_matches':'no_visible_match'}
  return {...report,status:'retry_authorized',...authorizeShotRetry(record,audit)}
}
