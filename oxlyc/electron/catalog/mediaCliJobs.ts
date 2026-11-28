import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { hardenedFetch } from '../hardenedFetch'
import { contentTypeFromPath, extensionFromMime } from '../assets/assetPaths'
import type { ProcessOperationInput } from './processOperation'
import { cliArray as list, cliRecord as rec, mediaCliModelKey, type MediaCliModel, type MediaCliProvider } from './mediaCliContract'
import { runMediaCli, safeMediaCliError } from './mediaCliProcess'
import { boundMediaCliCanvas, requireMediaCliIdentity } from './mediaCliService'
import { nadouModel, NADOU_SCENARIOS, xiaoyunqueModel } from './mediaCliSchema'
import { materializeMediaCliInputs, validateMediaCliInputs, xiaoyunqueGenerationArgs } from './mediaCliInputs'
import { mediaCliJobDir, mediaCliJobResult, readMediaCliJob, saveMediaCliJob, type MediaCliJob } from './mediaCliJobStore'
import { queryNadouCanvasJob, submitNadouCanvasJob } from './nadouCanvasJobs'

async function currentModel(selected: MediaCliModel): Promise<MediaCliModel> {
  if (selected.provider === 'xiaoyunque') {
    const data = await runMediaCli('xiaoyunque', ['model', 'describe', selected.kind === 'image' ? selected.name : String(selected.raw.key), '--type', selected.kind, '--refresh'])
    const model = xiaoyunqueModel(rec(data.model), selected.kind)
    if (model && model.id === selected.id) return model
  } else {
    const scenario = selected.modes[0]?.id as keyof typeof NADOU_SCENARIOS
    if (!NADOU_SCENARIOS[scenario]) throw new Error('模型场景不受支持，请重新同步模型。')
    const data = await runMediaCli('nadou', ['model', 'schema', String(selected.raw.name), '--scenario', scenario])
    const model = nadouModel(rec(data.schema), scenario, selected.name)
    if (model && model.id === selected.id) return model
  }
  throw new Error('该模型当前不可用，请同步目录后重新选择。')
}
export async function startMediaCliOperation(p: MediaCliProvider, input: ProcessOperationInput) {
  if (process.env.OXLYC_MEDIA_CLI_NO_GENERATION === '1') throw new Error('当前验证环境禁止提交生成任务。')
  const scope = await requireMediaCliIdentity(p), modelContext = rec(input.context.model), meta = rec(modelContext.meta)
  const selected = meta.mediaCliModel as MediaCliModel | undefined
  if (!selected || selected.provider !== p || meta.mediaCliScope !== scope || mediaCliModelKey(selected) !== modelContext.modelKey) throw new Error('模型目录与当前账号不一致，请在设置中同步模型。')
  const request = rec(input.context.request), params = rec(request.params), prompt = String(request.prompt || '')
  const canvas = await boundMediaCliCanvas(p, input.projectId, scope), model = await currentModel(selected)
  const mode = model.modes.find(m => m.id === params.media_cli_mode) || (!params.media_cli_mode ? model.modes[0] : undefined)
  if (!mode) throw new Error('所选模式已经不可用，请重新选择。')
  const checked = validateMediaCliInputs(model, mode, prompt, params)
  const job: MediaCliJob = { id: `media-cli-${randomUUID()}`, provider: p, projectId: input.projectId, scope, canvas, model, modeId: mode.id, status: 'submitting', error: '', urls: [] }
  fs.mkdirSync(mediaCliJobDir(p, job.id), { recursive: true }); saveMediaCliJob(job)
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-cli-input-'))
  try {
    const refs = await materializeMediaCliInputs(checked.refs, job.projectId, temp)
    await requireMediaCliIdentity(p, scope)
    if (p === 'nadou') await submitNadouCanvasJob(job, mode, prompt, checked.values, refs)
    else {
      job.stage = 'submit'; saveMediaCliJob(job)
      const result = await runMediaCli(p, [...xiaoyunqueGenerationArgs(model, mode, prompt, checked.values, refs), '--team-id', canvas.spaceId], { timeoutMs: 180_000 })
      if (typeof result.thread_id !== 'string' || !result.thread_id || typeof result.run_id !== 'string' || !result.run_id) throw new Error('生成提交结果未确认，请检查官方任务；不会自动重新提交。')
      job.threadId = result.thread_id; job.runId = result.run_id; job.status = 'queued'; saveMediaCliJob(job)
    }
  } catch (e) {
    job.error = `${safeMediaCliError(e)} 已保留原任务记录；不会自动再次提交。`
    // A persisted official receipt may contain an accepted task even if the CLI timed out.
    job.status = job.receipt && fs.existsSync(job.receipt) ? 'queued' : 'failed'
    saveMediaCliJob(job)
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
  return mediaCliJobResult(job)
}
async function importResult(job: MediaCliJob, input: ProcessOperationInput, source: string, bytes: Buffer, mime: string) {
  if (job.imported?.[source]) return job.imported[source]
  await requireMediaCliIdentity(job.provider, job.scope)
  if (!mime.startsWith(`${job.model.kind}/`)) throw new Error('官方产物类型与请求不一致。')
  const ext = extensionFromMime(mime, job.model.kind === 'image' ? 'png' : 'mp4')
  const saved = input.writeAsset(job.projectId, bytes, `${job.id}-${Object.keys(job.imported || {}).length}.${ext}`, mime,
    { kind: 'generated', provider: job.provider, mediaCliJobId: job.id, remoteTaskId: job.taskId || job.runId || '', remoteCanvasId: job.canvas.id, remoteSpaceId: job.canvas.spaceId }) as { data?: { url?: string } }
  if (!saved.data?.url) throw new Error('结果写入项目素材失败，可重新查询原任务。')
  job.imported = { ...job.imported, [source]: saved.data.url }; saveMediaCliJob(job)
  return saved.data.url
}
async function publishXiaoyunque(job: MediaCliJob, source: string, localPath: string) {
  if (job.published?.[source]) return
  if (job.pendingPublish) throw new Error('小云雀画布上一次写入结果未确认，请检查原画布；不会重复上传或插入。')
  await requireMediaCliIdentity(job.provider, job.scope)
  job.pendingPublish = source; job.stage = 'publish-upload'; saveMediaCliJob(job)
  const uploaded = await runMediaCli('xiaoyunque', ['upload-file', '--path', localPath, '--team-id', job.canvas.spaceId], { timeoutMs: 180_000 })
  if (typeof uploaded.asset_id !== 'string' || !uploaded.asset_id) throw new Error('小云雀未返回上传素材标识。')
  job.stage = 'publish-node'; saveMediaCliJob(job)
  const created = await runMediaCli('xiaoyunque', ['canvas', 'command', 'run', 'create_biz_node', '--canvas-id', job.canvas.id, '--team-id', job.canvas.spaceId, '--file', '-'],
    { semantic: true, stdin: { nodeKind: job.model.kind, initialData: { pippitAssetId: uploaded.asset_id } }, timeoutMs: 180_000 })
  if (created.ok !== true) throw new Error('小云雀结果节点未确认保存。')
  // The official runtime only returns success after waitUntilSaved / transaction ACK.
  job.published = { ...job.published, [source]: uploaded.asset_id }; delete job.pendingPublish; saveMediaCliJob(job)
}
const pending = new Map<string, Promise<ReturnType<typeof mediaCliJobResult>>>()
export async function queryMediaCliOperation(p: MediaCliProvider, input: ProcessOperationInput) {
  const id = String(rec(input.context.providerMeta).task_id || ''), job = readMediaCliJob(p, id)
  if (job.provider !== p || job.projectId !== input.projectId) throw new Error('该媒体任务不属于当前项目。')
  await requireMediaCliIdentity(p, job.scope)
  const key = `${p}:${id}`
  if (!pending.has(key)) pending.set(key, query(job, input).finally(() => { pending.delete(key) }))
  return pending.get(key)!
}
async function query(job: MediaCliJob, input: ProcessOperationInput) {
  if (job.status === 'succeeded' || job.status === 'failed') return mediaCliJobResult(job)
  if (job.provider === 'nadou') {
    const result = await queryNadouCanvasJob(job)
    if (result.status === 'succeeded') {
      const urls = []
      for (const url of result.urls) {
        if (job.imported?.[url]) { urls.push(job.imported[url]); continue }
        const data = await hardenedFetch(url, { maxBytes: 512 * 1024 * 1024, timeoutMs: 180_000, allowContentTypes: [`${job.model.kind}/`] })
        urls.push(await importResult(job, input, url, data.bytes, data.contentType))
      }
      job.urls = urls
    }
    job.status = result.status; job.error = result.error || ''; saveMediaCliJob(job); return mediaCliJobResult(job)
  }
  if (!job.threadId || !job.runId) throw new Error('原任务标识缺失，请检查小云雀任务，不要重新提交。')
  const dir = path.join(mediaCliJobDir(job.provider, job.id), 'outputs'); fs.mkdirSync(dir, { recursive: true })
  const result = await runMediaCli('xiaoyunque', ['query-result', '--thread-id', job.threadId, '--run-id', job.runId, '--team-id', job.canvas.spaceId, '--download-dir', dir], { timeoutMs: 180_000 })
  if (result.thread_id && result.thread_id !== job.threadId || result.run_id && result.run_id !== job.runId) throw new Error('查询返回了其他任务的产物。')
  if (result.error_message) {
    // Downloads can fail after a successful generation; preserve the original job for a later read.
    throw new Error(safeMediaCliError(result.error_message))
  }
  if (result.completed !== true) { job.status = 'running'; saveMediaCliJob(job); return mediaCliJobResult(job) }
  const rows = list(result[job.model.kind === 'image' ? 'images' : 'videos'])
  if (!rows.length) throw new Error('任务结束但没有返回预期媒体，请检查原任务。')
  const urls = []
  for (const row of rows) {
    const item = rec(row), localPath = path.resolve(String(item.output_path || ''))
    const relative = path.relative(dir, localPath)
    if (!item.download_url || !relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(localPath) || fs.lstatSync(localPath).isSymbolicLink()) throw new Error('CLI 下载产物路径无效。')
    const source = `${job.runId}:${relative}`
    const mime = contentTypeFromPath(localPath)
    urls.push(await importResult(job, input, source, fs.readFileSync(localPath), mime))
    await publishXiaoyunque(job, source, localPath)
  }
  job.urls = urls; job.status = 'succeeded'; job.error = ''; saveMediaCliJob(job)
  return mediaCliJobResult(job)
}
