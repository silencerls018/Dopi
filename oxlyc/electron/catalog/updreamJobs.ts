import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hardenedFetch } from '../hardenedFetch'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { absolutePathFromLocalAssetUrlAnyProject } from '../assets/localAssetFile'
import { contentTypeFromPath, extensionFromMime } from '../assets/assetPaths'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { materializeAssetToPath, toUrlList } from './dreaminaInputFiles'
import { cliRecord as record } from './mediaCliContract'
import type { ProcessOperationInput } from './processOperation'
import { prepareUpdreamGeneration, updreamPrompt, updreamReferenceParams, type UpdreamReferences } from './updreamArguments'
import { assertUpdreamIdentity, initializeUpdreamIdentity, runUpdreamCli, safeUpdreamError, UpdreamCommandError, updreamRoot } from './updreamProcess'
import { parseUpdreamModels, updreamModel, type UpdreamKind } from './updreamSchema'
import { updreamBoundCanvas } from './updreamService'

type Job = {
  id: string
  scope: string
  projectId: string
  remoteProjectId: string
  modelKey: string
  type: UpdreamKind
  requestHash: string
  taskId?: string
  nodeId?: string
  status: 'submitting' | 'queued' | 'running' | 'succeeded' | 'failed'
  text?: string
  error: string
  urls: string[]
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function jobPath(id: string) {
  if (!id.startsWith('updream-') || !uuid.test(id.slice(8))) throw new Error('Updream 本地任务标识无效。')
  return path.join(updreamRoot(), 'jobs', id + '.json')
}
const save = (job: Job) => writeJsonFileAtomic(jobPath(job.id), job)
const result = (job: Job) => ({
  response: { submit_id: job.id, gen_status: job.status, urls: job.status === 'succeeded' ? job.urls : [],
    ...(job.type === 'text' && job.text && { text: job.text }), fail_reason: job.error },
  request: { modelKey: job.modelKey, remoteProjectId: job.remoteProjectId },
})

function selection(input: ProcessOperationInput) {
  const selected = record(input.context.model)
  const meta = record(selected.meta)
  const modelKey = String(selected.modelKey || '')
  const model = updreamModel(modelKey, meta)
  if (!input.projectId || selected.vendorKey !== 'updream' || !model || selected.kind !== model.kind ||
      meta.updreamAvailable !== true || typeof meta.updreamScope !== 'string') {
    throw new Error('Updream 模型与项目不可用，请重新打开项目并同步模型。')
  }
  const identity = assertUpdreamIdentity(meta.updreamScope)
  return { identity, modelKey, model }
}

function assertBound(job: Job) {
  const identity = assertUpdreamIdentity(job.scope)
  if (updreamBoundCanvas(job.projectId, job.scope)?.id !== job.remoteProjectId) {
    throw new Error('当前项目的 Updream 绑定已变更，请重新确认后生成。')
  }
  return identity
}

async function upload(job: Job, refs: UpdreamReferences, temp: string) {
  const uploaded: UpdreamReferences = { image: [], video: [], audio: [] }
  const cache = new Map<string, string>()
  for (const kind of ['image', 'video', 'audio'] as const) {
    for (const url of refs[kind]) {
      const cacheKey = kind + ':' + url
      const existing = cache.get(cacheKey)
      if (existing) { uploaded[kind].push(existing); continue }
      // Do not interpret arbitrary renderer strings or file:// URLs as paths to upload.
      const file = url.startsWith('oxlyc-local://') ? absolutePathFromLocalAssetUrlAnyProject(url)
        : /^(https?:\/\/|data:)/i.test(url) ? (await materializeAssetToPath(url, job.projectId, temp)).filePath : null
      if (!file || !contentTypeFromPath(file).startsWith(kind + '/')) throw new Error('Updream 参考素材无法读取或类型不匹配。')
      const stat = await fs.promises.lstat(file)
      if (!stat.isFile() || !stat.size) throw new Error('Updream 参考素材为空或无效。')
      if (kind === 'image' && stat.size > 20 * 1024 * 1024) throw new Error('Updream 单张参考图片不能超过 20 MB。')
      const name = `dopi-${randomUUID()}${path.extname(file)}`
      const data = await runUpdreamCli(['--project', job.remoteProjectId, 'asset', 'upload', file, '--name', name], assertBound(job), 660_000)
      const remote = record(data.asset).url
      if (typeof remote !== 'string' || !remote.startsWith('https://')) throw new Error('Updream 上传完成后没有返回可用素材地址。')
      cache.set(cacheKey, remote)
      uploaded[kind].push(remote)
    }
  }
  return uploaded
}

function checkOwnership(job: Job, data: Record<string, unknown>) {
  if ((data.project_id != null && String(data.project_id) !== job.remoteProjectId) ||
      (data.node_id != null && job.nodeId && String(data.node_id) !== job.nodeId) ||
      (data.task_id != null && job.taskId && data.task_id !== job.taskId) ||
      (data.kind && data.kind !== job.type && !(job.type === 'music' && data.kind === 'audio'))) {
    throw new Error('Updream 回执与原任务不一致，请在官方画布核对。')
  }
}

function saveReceipt(job: Job, data: Record<string, unknown>) {
  checkOwnership(job, data)
  if (data.node_id != null && /^[1-9]\d*$/.test(String(data.node_id))) job.nodeId = String(data.node_id)
  if (typeof data.task_id === 'string' && uuid.test(data.task_id)) {
    job.taskId = data.task_id
    job.status = 'queued'
  }
  if (['failed', 'cancelled', 'canceled'].includes(String(data.status))) {
    job.status = 'failed'
    job.error = safeUpdreamError(data.error_message || data.message || data.error || 'Updream 生成失败。')
  }
}

async function submit(job: Job, prepared: ReturnType<typeof prepareUpdreamGeneration>, prompt: string) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-updream-'))
  try {
    const refs = await upload(job, prepared.refs, temp)
    const params = updreamReferenceParams(prepared.model, prepared.params, refs)
    const file = path.join(temp, 'params.json')
    fs.writeFileSync(file, JSON.stringify(params), { mode: 0o600 })
    const args = ['--project', job.remoteProjectId, 'generate', job.type, '--new-node', '--model', prepared.model.key,
      '--prompt', updreamPrompt(prompt, prepared.model.key, refs, params.generate_type),
      '--params-json', file, '--idempotency-key', job.id.slice(8)]
    const identity = assertBound(job)
    save(job)
    try {
      const data = await runUpdreamCli(args, identity, 180_000)
      saveReceipt(job, data)
      if (job.status === 'submitting') throw new Error('未收到可查询的 Updream 任务编号。')
    } catch (error) {
      if (error instanceof UpdreamCommandError) saveReceipt(job, error.data)
      if (!job.taskId) {
        job.error = safeUpdreamError(error) + ' 请核对 Updream 原项目，本次请求不会自动重发。'
        job.status = 'failed'
      }
    }
    save(job)
    return result(job)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

const submitting = new Map<string, { requestHash: string; pending: Promise<ReturnType<typeof result>> }>()

function submissionId(projectId: string, scope: string, key: unknown) {
  if (typeof key !== 'string' || !key) return 'updream-' + randomUUID()
  const hash = createHash('sha256').update(JSON.stringify([projectId, scope, key])).digest('hex')
  return `updream-${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export async function startUpdreamOperation(input: ProcessOperationInput) {
  await initializeUpdreamIdentity()
  const { identity, modelKey, model } = selection(input)
  const { projectId } = input
  const request = record(input.context.request), params = record(request.params)
  const prompt = String(request.prompt || '')
  const id = submissionId(projectId, identity.scope, params.idempotencyKey)
  const expected = prepareUpdreamGeneration(modelKey, { updreamModel: model }, prompt, params)
  const requestHash = createHash('sha256').update(JSON.stringify([modelKey, prompt, expected.params, expected.refs])).digest('hex')
  const active = submitting.get(id)
  if (active) {
    if (active.requestHash !== requestHash) throw new Error('Updream 本次提交标识与正在生成的内容不一致。')
    return active.pending
  }
  if (fs.existsSync(jobPath(id))) {
    const saved = readJsonFile(jobPath(id)) as Job
    if (saved.id !== id || saved.scope !== identity.scope || saved.projectId !== projectId || saved.modelKey !== modelKey ||
        saved.type !== model.type || saved.requestHash !== requestHash || saved.status === 'submitting') {
      throw new Error('请先核对此次 Updream 提交的原任务，避免重复生成。')
    }
    return result(saved)
  }
  const canvas = updreamBoundCanvas(projectId, identity.scope)
  if (!canvas || !/^[1-9]\d{0,19}$/.test(canvas.id)) throw new Error('请在设置中为当前项目选择或新建 Updream 项目。')
  const job: Job = { id, projectId, scope: identity.scope, modelKey, remoteProjectId: canvas.id, requestHash,
    type: model.type, status: 'submitting', urls: [], error: '' }
  const execute = async () => {
    const [project, directory] = await Promise.all([
      runUpdreamCli(['project', 'get', canvas.id], identity),
      runUpdreamCli(['model', 'list', '--type', model.type], identity),
    ])
    if (String(record(project.project ?? project).project_id) !== canvas.id) throw new Error('Updream 项目已变更，请重新绑定。')
    const live = parseUpdreamModels(model.type, directory).find(row => row.key === model.key)
    if (!live) throw new Error('Updream 模型已不可用，请同步目录后重新选择。')
    const prepared = prepareUpdreamGeneration(modelKey, { updreamModel: live }, prompt, params)
    if (JSON.stringify(prepared.params) !== JSON.stringify(expected.params)) {
      throw new Error('Updream 模型默认参数有变，请同步模型并确认参数后再生成。')
    }
    if ((request.kind === 'image_edit' || request.kind === 'image_to_video') && !prepared.refs.image.length) {
      throw new Error('该 Updream 生成模式需要图片，请先添加参考图。')
    }
    return submit(job, prepared, prompt)
  }
  const pending = execute().finally(() => submitting.delete(id))
  submitting.set(id, { requestHash, pending })
  return pending
}

function resultMime(bytes: Buffer, kind: 'image' | 'video' | 'audio') {
  const head = bytes.subarray(0, 128)
  if (kind === 'audio') {
    const tag = head.toString('ascii', 0, 4)
    if (tag.startsWith('ID3') || (head[0] === 255 && (head[1] & 224) === 224)) return 'audio/mpeg'
    if (tag === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav'
    if (tag === 'OggS') return 'audio/ogg'
    if (tag === 'fLaC') return 'audio/flac'
    if (head.toString('ascii', 4, 8) === 'ftyp') return 'audio/mp4'
  }
  const mime = sniffMediaContentType(head)
  if (!mime?.startsWith(kind + '/') || mime === 'image/svg+xml') throw new Error('Updream 成品类型与任务不符，请检查官方结果。')
  return mime
}

async function download(job: Job, input: ProcessOperationInput, urls: string[]) {
  if (job.type === 'text') throw new Error('Updream 文字任务没有媒体文件。')
  const kind = job.type === 'music' ? 'audio' : job.type
  if (!urls.length || urls.some(url => !url.startsWith('https://'))) throw new Error('Updream 未返回可下载的成品，可稍后查询原任务。')
  // Use the output order because signed URLs can be renewed between polling attempts.
  for (let i = job.urls.length; i < urls.length; i++) {
    let bytes: Buffer
    try {
      const data = await hardenedFetch(urls[i], { timeoutMs: 180_000, maxBytes: 512 * 1024 * 1024,
        allowContentTypes: [kind + '/', 'application/octet-stream'] })
      bytes = data.bytes
    } catch {
      throw new Error('Updream 成品下载失败，请重新查询原任务，无需重复生成。')
    }
    const mime = resultMime(bytes, kind)
    assertUpdreamIdentity(job.scope)
    const written = input.writeAsset(job.projectId, bytes, `${job.id}-${i}.${extensionFromMime(mime)}`, mime,
      { kind: 'generated', provider: 'updream', updreamTaskId: job.taskId, updreamProjectId: job.remoteProjectId, updreamNodeId: job.nodeId })
    const local = record(record(written).data).url
    if (typeof local !== 'string' || !local) throw new Error('Updream 成品保存失败，请检查项目目录并重新查询原任务。')
    job.urls.push(local)
    save(job)
  }
}

async function poll(job: Job, input: ProcessOperationInput) {
  if (job.status === 'succeeded' || job.status === 'failed') return result(job)
  if (!job.taskId || !uuid.test(job.taskId)) throw new Error('Updream 提交状态待核对，请查看原项目。')
  const data = await runUpdreamCli(['--project', job.remoteProjectId, 'task', 'get', job.taskId], assertUpdreamIdentity(job.scope))
  assertUpdreamIdentity(job.scope)
  checkOwnership(job, data)
  const status = String(data.status || '')
  if (status === 'completed' || status === 'succeeded') {
    if (job.type === 'text') {
      if (typeof data.result_text !== 'string' || !data.result_text.trim()) throw new Error('Updream 暂未返回文字，请稍后查询原任务。')
      job.text = data.result_text
    } else await download(job, input, toUrlList(data.result_urls ?? data.result_url))
    job.status = 'succeeded'
  } else if (['failed', 'cancelled', 'canceled'].includes(status)) {
    job.status = 'failed'
    job.error = safeUpdreamError(data.error_message || data.message || data.error || 'Updream 任务生成失败。')
  } else if (['queued', 'pending', 'running', 'processing', 'waiting_asset_review', 'submitted', 'in_progress'].includes(status)) {
    job.status = 'running'
  } else throw new Error('Updream 任务状态暂时无法识别，请稍后查询原任务。')
  save(job)
  return result(job)
}

const queries = new Map<string, Promise<ReturnType<typeof result>>>()
export async function queryUpdreamOperation(input: ProcessOperationInput) {
  await initializeUpdreamIdentity()
  const { identity, model, modelKey } = selection(input)
  const id = String(record(input.context.providerMeta).task_id || '')
  const job = readJsonFile(jobPath(id)) as Job
  if (job.id !== id || job.projectId !== input.projectId || job.scope !== identity.scope ||
      job.type !== model.type || job.modelKey !== modelKey) throw new Error('Updream 任务与当前项目、账号或模型不匹配。')
  const active = queries.get(id)
  if (active) return active
  const pending = poll(job, input).finally(() => queries.delete(id))
  queries.set(id, pending)
  return pending
}
