import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { projectDirById } from '../projects/repository'
import { writeJsonFileAtomic } from '../jsonFile'
import { inspectGenerationDelivery, mergeGenerationDelivery, type CanvasGenerationDelivery, type CanvasGenerationReceipt } from '../shared/canvasGenerationDelivery'
import type { ProjectGateway } from './gateway'
import { canvasPromptVersion } from './canvasReadView'
import type { ShotBlockingCue } from '../shared/shotBlockingDraft'
import type { GenerateIntent } from './generationTaskResults'

export type GenerationDeliveryRecord = CanvasGenerationDelivery & {
  signature: string
  requestedNodeId?: string
  promptVersion?: string
  vendor: string
  modelKey: string
  status: 'generating' | 'pending' | 'delivered'
  createdAt: number
  updatedAt: number
  error?: string
  receipt?: CanvasGenerationReceipt
  providerTask?: { id: string; kind: string; prompt: string; intent?: GenerateIntent }
  shotBlocking4kDelivery?: true
  shotBlockingCue?: ShotBlockingCue
}

export function generationRequestSignature(input:{vendor:string;modelKey:string;intent?:string;kind?:string;params?:Record<string,unknown>;references?:string[];replaceExisting?:boolean},prompt:string):string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key,entry]) => [key,canonical(entry)])) : value
  return createHash('sha256').update(JSON.stringify(canonical({ vendor: input.vendor, modelKey: input.modelKey,
    intent: input.intent || 'image', kind: input.kind || '', prompt: prompt.trim(), params: input.params || {}, references: input.references || [], replaceExisting: input.replaceExisting === true }))).digest('hex')
}

function directory(projectId: string): string {
  const root = projectDirById(projectId)
  if (!root) throw new Error(`项目不存在: ${projectId}`)
  return path.join(root, '.oxlyc', 'generation-deliveries')
}
function filename(projectId: string, id: string): string {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('无效的生成交付编号')
  return path.join(directory(projectId), `${id}.json`)
}
export function saveGenerationDelivery(record: GenerationDeliveryRecord): void {
  const file = filename(record.projectId, record.id)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeJsonFileAtomic(file, record)
}
export function readGenerationDelivery(projectId: string, id: string): GenerationDeliveryRecord {
  const record = JSON.parse(fs.readFileSync(filename(projectId, id), 'utf8')) as GenerationDeliveryRecord
  if (record.projectId !== projectId || record.id !== id) throw new Error('生成交付记录不属于当前项目')
  return record
}
export function findGenerationDelivery(projectId: string, id: string) {
  try { return readGenerationDelivery(projectId, id) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

export function listShotDeliveries(projectId: string) {
  return fs.readdirSync(directory(projectId)).filter(name => /^shot-[0-9a-f]{64}\.json$/.test(name))
    .map(name => readGenerationDelivery(projectId,name.slice(0,-5)))
}

/** Two hosts may observe the same canvas before either one has submitted. Only the first can spend. */
export function claimShotGeneration(record: GenerationDeliveryRecord): boolean {
  const file = filename(record.projectId, record.id)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  try { fs.writeFileSync(file, JSON.stringify(record), { flag: 'wx' }); return true }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error }
}
export function listPendingGenerationDeliveries(projectId: string, canvasId: string, includeAccepted = false): GenerationDeliveryRecord[] {
  const dir = directory(projectId)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(name => /^[a-zA-Z0-9-]{1,100}\.json$/.test(name)).flatMap(name => {
    try {
      const record = readGenerationDelivery(projectId, name.slice(0, -5))
      const accepted = includeAccepted && record.status === 'generating' && record.providerTask && !record.error
      return record.canvasId === canvasId && (record.status === 'pending' || accepted) ? [record] : []
    } catch { return [] }
  })
}

/** Resolve the exact compared text only in memory. The sent prompt is often identical,
 * but a video may contain provider-only instructions. The gateway checks it atomically
 * at merge time, including a retry through the ordinary generation path. */
async function guardedDelivery(record: GenerationDeliveryRecord, gateway: ProjectGateway): Promise<CanvasGenerationDelivery | CanvasGenerationReceipt> {
  if (!record.promptVersion) return record
  const submitted = record.results[0]?.provenance?.prompt
  if (typeof submitted === 'string' && canvasPromptVersion(submitted) === record.promptVersion)
    return { ...record, expectedPrompt: submitted }
  const current = await gateway.readDoc(record.canvasId)
  const existing = inspectGenerationDelivery(current, record)
  if (existing) return existing
  const prompt = current.nodes.find(node => node.id === record.nodeId)?.prompt ?? ''
  if (canvasPromptVersion(prompt) !== record.promptVersion) throw new Error('原提示词已变化，未覆盖新内容')
  return { ...record, expectedPrompt: prompt }
}

async function applyDelivery(delivery: CanvasGenerationDelivery, gateway: ProjectGateway) {
  if (gateway.deliverGeneration) return gateway.deliverGeneration(delivery, delivery.canvasId)
  const before = await gateway.readDoc(delivery.canvasId)
  const existing = inspectGenerationDelivery(before, delivery)
  if (existing) return existing
  await gateway.apply(mergeGenerationDelivery(before, delivery), before, delivery.canvasId)
  return { nodeIds: [delivery.nodeId], resultIds: delivery.results.map(result => result.id) }
}

/** No vendor call here. A renderer failure never becomes another paid submission. */
export async function deliverSavedGeneration(record: GenerationDeliveryRecord, gateway: ProjectGateway) {
  if (!record.results.length) return { nodeId: record.nodeId, targetCanvasId: record.canvasId, status: 'generation_unknown', assets: [], error: '还没有收到这次生成的完成结果，请检查原任务；本次操作没有重新生成。' }
  let checked: CanvasGenerationDelivery | CanvasGenerationReceipt | undefined
  try {
    checked = await guardedDelivery(record, gateway)
    const receipt = 'nodeIds' in checked ? checked : await applyDelivery(checked, gateway)
    saveGenerationDelivery({ ...record, status: 'delivered', updatedAt: Date.now(), error: undefined, receipt })
    return { nodeId: record.nodeId, targetCanvasId: record.canvasId, ...receipt, status: 'succeeded', assets: record.results, taskId: record.id,
      delivery: { id: record.id, status: 'delivered' },
      ...(record.results[0]?.text ? { text: record.results[0].text } : {}) }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const message = `已生成 ${record.results.length} 份结果，画布交付待恢复。${reason}。请找回原任务的结果，勿重复生成。`
    try {
      // A late failure from a second host cannot undo a confirmed delivery.
      if (readGenerationDelivery(record.projectId, record.id).status !== 'delivered') {
        saveGenerationDelivery({ ...record, status: 'pending', updatedAt: Date.now(), error: reason })
        if (checked && 'results' in checked) await gateway.markGenerationPending?.(checked, message, record.canvasId)
      }
    } catch { /* The durable receipt keeps the assets. A changed target must remain untouched. */ }
    return { nodeId: record.nodeId, targetCanvasId: record.canvasId, status: 'delivery_pending', generationStatus: 'succeeded', assets: record.results, taskId: record.id,
      delivery: { id: record.id, status: 'pending' }, error: message }
  }
}
