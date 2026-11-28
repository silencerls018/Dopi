import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { cliArray as list, cliRecord as rec, type MediaCliMode } from './mediaCliContract'
import { MediaCliError, runMediaCli } from './mediaCliProcess'
import { requireMediaCliIdentity } from './mediaCliService'
import { mediaCliJobDir, saveMediaCliJob, type MediaCliJob } from './mediaCliJobStore'
import type { MediaCliReference } from './mediaCliInputs'

const context = (job: MediaCliJob) => ['--canvas-id', job.canvas.id]
function nodes(data: Record<string, unknown>): Record<string, unknown>[] {
  return list(data.nodes ?? rec(data.graph).nodes ?? rec(data.snapshot).nodes).map(rec)
}
async function readNode(job: MediaCliJob, id: string, kind = job.model.kind as string) {
  const data = await runMediaCli('nadou', ['canvas', 'node', 'list', ...context(job), '--type', kind])
  const node = nodes(data).find(n => String(n.id) === id)
  if (!node) throw new Error('官方画布尚未返回目标节点，请稍后查询原任务。')
  return rec(node.data)
}
async function createNode(job: MediaCliJob, kind: string, label: string) {
  const key = randomUUID(); job.stage = `create-node:${key}`; saveMediaCliJob(job)
  const data = await runMediaCli('nadou', ['canvas', 'node', 'create', ...context(job), '--stdin', '--auto-layout-only', '--idempotency-key', key], { stdin: { type: kind, data: { label } } })
  const ids = list(data.created_node_ids)
  if (ids.length !== 1 || typeof ids[0] !== 'string') throw new Error('节点写入结果未确认，请检查原画布；不会重复创建。')
  return ids[0]
}
const operation = (id: string, functionId: string, input: Record<string, unknown>, operationId = 'operation') => ({ version: 1, operations: [{ operation_id: operationId, node_id: id, function_id: functionId, input }] })
async function runFunction(job: MediaCliJob, body: unknown, suffix: string) {
  const receipt = path.join(mediaCliJobDir(job.provider, job.id), `${suffix}.json`)
  job.stage = suffix; saveMediaCliJob(job)
  await runMediaCli('nadou', ['canvas', 'function', 'run', ...context(job), '--stdin', '--submit', '--receipt-file', receipt], { stdin: body, timeoutMs: 180_000 })
  return receipt
}
/** Only published task identifier fields are considered, never arbitrary URLs or ids. */
export function nadouTaskIds(value: unknown): string[] {
  const ids = new Set<string>()
  const visit = (v: unknown, depth: number) => {
    if (depth > 20) return
    if (Array.isArray(v)) { v.forEach(x => visit(x, depth + 1)); return }
    for (const [key, child] of Object.entries(rec(v))) {
      if (['task_id', 'taskId', 'aiTaskId'].includes(key) && (typeof child === 'string' && child || typeof child === 'number' && Number.isSafeInteger(child))) ids.add(String(child))
      else if (typeof child === 'object') visit(child, depth + 1)
    }
  }
  visit(value, 0); return [...ids]
}
export async function submitNadouCanvasJob(job: MediaCliJob, mode: MediaCliMode, prompt: string, values: Record<string, unknown>, refs: MediaCliReference[]) {
  // No guessed handle names: only generic reference scenarios are exposed until the
  // official frame-role mapping is available to this host.
  if (refs.some(r => r.role === 'first_frame' || r.role === 'last_frame')) throw new Error('纳逗 Pro 首尾帧连线角色尚未适配，请选择文字或多参考模式。')
  job.nodeId = await createNode(job, job.model.kind, `Dopi · ${job.model.name}`); saveMediaCliJob(job)
  const sources: string[] = []
  for (const [index, ref] of refs.entries()) {
    const source = await createNode(job, ref.kind, `Dopi · 参考 ${index + 1}`)
    await runFunction(job, operation(source, `F_${ref.kind.toUpperCase()}_UPLOAD`, { source: pathToFileURL(ref.path).href }), `upload-${index}`)
    const uploaded = await readNode(job, source, ref.kind)
    if (typeof uploaded.url !== 'string' || !uploaded.url) throw new Error('参考素材上传尚未确认，已停止生成。')
    sources.push(source)
    const key = randomUUID(); job.stage = `edge:${key}`; saveMediaCliJob(job)
    await runMediaCli('nadou', ['canvas', 'edge', 'connect', ...context(job), '--stdin', '--idempotency-key', key], { stdin: { source, target: job.nodeId } })
  }
  const graph = await runMediaCli('nadou', ['canvas', 'get', ...context(job), '--raw'])
  const incoming = list(graph.edges ?? rec(graph.graph).edges).map(rec).filter(e => e.target === job.nodeId)
  if (incoming.length !== sources.length || sources.some(source => incoming.filter(e => e.source === source).length !== 1)) throw new Error('参考连线回读不一致，已停止生成。')
  await runFunction(job, operation(job.nodeId, mode.functionId!, { prompt, model_name: job.model.raw.name, model_params: values }), 'configure')
  const node = await readNode(job, job.nodeId)
  if (node.modelName !== job.model.raw.name || node.prompt !== prompt) throw new Error('保存后的模型或提示词不一致，已停止生成。')
  const submit = operation(job.nodeId, job.model.kind === 'image' ? 'F_IMAGE_SUBMIT' : 'F_VIDEO_SUBMIT', {}, 'generate')
  await runMediaCli('nadou', ['points', 'summary'])
  const estimate = await runMediaCli('nadou', ['canvas', 'function', 'estimate', ...context(job), '--stdin'], { stdin: submit })
  if (typeof estimate.estimate_sha256 !== 'string' || !/^[a-f\d]{64}$/.test(estimate.estimate_sha256)) throw new Error('官方估价没有返回有效摘要，已停止生成。')
  await requireMediaCliIdentity('nadou', job.scope)
  const current = await runMediaCli('nadou', ['space', 'current'])
  if (String(rec(current.current).id) !== job.canvas.spaceId) throw new Error('计费空间已变化，已停止生成。')
  job.receipt = path.join(mediaCliJobDir(job.provider, job.id), 'generation.json'); job.stage = 'submit'; saveMediaCliJob(job)
  const result = await runMediaCli('nadou', ['canvas', 'function', 'run', ...context(job), '--stdin', '--confirm-estimate-sha256', estimate.estimate_sha256, '--submit', '--receipt-file', job.receipt], { stdin: submit, timeoutMs: 180_000 })
  const ids = nadouTaskIds(fs.existsSync(job.receipt) ? JSON.parse(fs.readFileSync(job.receipt, 'utf8')) : result)
  if (ids.length === 1) job.taskId = ids[0]
  job.status = 'queued'; saveMediaCliJob(job)
}
export async function queryNadouCanvasJob(job: MediaCliJob): Promise<{ status: 'running' | 'failed' | 'succeeded'; urls: string[]; error?: string }> {
  if (!job.receipt || !fs.existsSync(job.receipt)) throw new Error('原任务回执缺失，请检查官方画布，不要重复生成。')
  if (!job.taskId) { const ids = nadouTaskIds(JSON.parse(fs.readFileSync(job.receipt, 'utf8'))); if (ids.length === 1) { job.taskId = ids[0]; saveMediaCliJob(job) } }
  try {
    await runMediaCli('nadou', ['canvas', 'function', 'wait', ...context(job), '--receipt-file', job.receipt, '--timeout', '5s'], { timeoutMs: 30_000 })
  } catch (e) {
    if (!(e instanceof MediaCliError) || !/TIMEOUT|PENDING|IN_PROGRESS/.test(e.code)) throw e
    return { status: 'running', urls: [] }
  }
  if (!job.taskId || !job.nodeId) throw new Error('回执尚未提供唯一原任务标识，已保留原回执，请核对官方画布。')
  const node = await readNode(job, job.nodeId)
  if (String(node.aiTaskId ?? '') !== job.taskId) throw new Error('目标节点已关联其他任务，不能把其产物归入原任务。')
  if (['FAILED', 'FAIL', 'CANCELED', 'CANCELLED'].includes(String(node.taskStatus).toUpperCase())) return { status: 'failed', urls: [], error: '官方生成任务失败，请检查原任务。' }
  if (!['COMPLETED', 'SUCCESS', 'SUCCEEDED'].includes(String(node.taskStatus).toUpperCase())) return { status: 'running', urls: [] }
  if (typeof node.url !== 'string' || !node.url || node.isGenerating === true || String(node.nodeStatus).toLowerCase() === 'taskrunning') return { status: 'running', urls: [] }
  return { status: 'succeeded', urls: [node.url] }
}
