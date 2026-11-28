import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { hardenedFetch } from '../hardenedFetch'
import { extensionFromMime } from '../assets/assetPaths'
import { readCatalog } from './catalogStore'
import { cliRecord as rec } from './mediaCliContract'
import { safeMediaCliError } from './mediaCliProcess'
import { materializeMediaCliInputs, validateMediaCliInputs } from './mediaCliInputs'
import { validProject } from './mediaCliService'
import type { ProcessOperationInput } from './processOperation'
import { creativeModelKey, type CreativeModel, type CreativeProvider, type CreativeJobView } from './creativeMediaContract'
import { boundCreativeProject, requireCreativeIdentity } from './creativeMediaService'
import { creativeJobDir, creativeJobResult, listCreativeJobs, readCreativeJob, saveCreativeJob, type CreativeJob } from './creativeMediaJobStore'
import { assertCreativeGenerationAllowed, sekoRequest, submitSkywork } from './creativeMediaApi'
import { refreshFlovaJob, startFlovaJob } from './flovaJobs'
import { flovaModel, flovaModelRows } from './creativeMediaSchema'
import { runFlova } from './flovaCli'

const active = new Map<string, Promise<void>>()
function background(job: CreativeJob, work: () => Promise<void>) {
  const promise = work().catch(error => {
    job.status = 'uncertain'; job.error = `${safeMediaCliError(error)} 不会自动重新提交，请查询原任务或查看官网记录。`
    try { saveCreativeJob(job) } catch { console.error('[creative-media] Unable to persist task state; automatic resubmission is disabled.') }
  }).finally(() => { active.delete(job.id) })
  active.set(job.id, promise)
}
async function downloadResults(job: CreativeJob) {
  if (!job.sources?.length) return
  for (const source of job.sources) {
    if (job.files?.some(f => f.source === source && fs.existsSync(f.path))) continue
    await requireCreativeIdentity(job.provider, job.scope)
    const data = await hardenedFetch(source, { maxBytes: 512 * 1024 * 1024, timeoutMs: 180_000, allowContentTypes: [`${job.model.kind}/`] })
    const mime = data.contentType.split(';')[0].trim()
    const file = path.join(creativeJobDir(job.provider, job.id), `output-${job.files?.length || 0}.${extensionFromMime(mime, job.model.kind === 'image' ? 'png' : 'mp4')}`)
    fs.writeFileSync(file, data.bytes)
    job.files = [...(job.files || []), { source, path: file, mime }]; saveCreativeJob(job)
  }
  job.status = 'ready'; job.stage = 'import'; job.error = ''; saveCreativeJob(job)
}
function remoteId(data: Record<string, unknown>) {
  if (typeof data.taskId !== 'string' || !data.taskId) throw new Error('服务未返回可确认的任务编号，请查看官网记录。')
  return data.taskId
}
export async function refreshSekoJob(job: CreativeJob) {
  const story = Boolean(job.storyTaskId), id = job.storyTaskId || job.planTaskId
  if (!id || job.stage === 'submit-story' && !job.storyTaskId) {
    job.status = 'uncertain'; job.error = '上次提交未保存可确认的任务编号，请先在 Seko 官网核对记录；不会自动重新提交。'; saveCreativeJob(job); return
  }
  if (job.stage === 'confirm-plan') return
  const result = await sekoRequest(job, `${story ? 'story' : 'plan'}-tasks/${encodeURIComponent(id)}/status`)
  if (String(result.taskId) !== id) throw new Error('Seko 查询返回了其他任务。')
  if (result.taskStatus === 'FAIL') { job.status = 'failed'; job.error = safeMediaCliError(result.taskStatusMsg || 'Seko 任务失败，请在官网查看详情。'); saveCreativeJob(job); return }
  if (result.taskStatus !== 'OK') { job.status = 'running'; saveCreativeJob(job); return }
  const payload = rec(result.result)
  if (story) {
    if (typeof payload.storyWorksUrl !== 'string' || !payload.storyWorksUrl) throw new Error('Seko 成片地址缺失，请查询原任务。')
    job.sources = [payload.storyWorksUrl]; job.stage = 'download'
  } else {
    if (typeof payload.docId !== 'string' || !payload.docId || payload.docAvailable === false) throw new Error('Seko 策划文档尚不可用，不能提交视频。')
    job.plan = payload; job.status = 'waiting'; job.stage = 'confirm-plan'; job.error = ''
  }
  saveCreativeJob(job)
}
export async function startCreativeOperation(p: CreativeProvider, input: ProcessOperationInput) {
  assertCreativeGenerationAllowed(); validProject(input.projectId)
  const scope = await requireCreativeIdentity(p), context = rec(input.context.model)
  const catalogModel = readCatalog().models.find(m => m.vendorKey === p && m.modelKey === context.modelKey && m.enabled)
  const meta = rec(catalogModel?.meta), model = meta.creativeModel as CreativeModel | undefined
  if (!model || model.provider !== p || meta.creativeScope !== scope || creativeModelKey(model) !== context.modelKey) throw new Error('当前模型与连接不一致，请在设置中同步。')
  if (p === 'flova') {
    const detail = await runFlova(['model', 'describe', String(model.raw.key), '--media-type', model.kind])
    const row = Array.isArray(detail.models) ? flovaModelRows(detail).find(r => String(r.model_key || r.key) === model.raw.key) : rec(detail.model || detail)
    if (!row || !flovaModel({ ...row, key: model.raw.key }, model.kind, detail)) throw new Error('该 Flova 模型当前不可用，请同步目录。')
  }
  const params = rec(rec(input.context.request).params), prompt = String(rec(input.context.request).prompt || '')
  const mode = model.modes.find(m => m.id === params.media_cli_mode) || (!params.media_cli_mode ? model.modes[0] : undefined)
  if (!mode) throw new Error('生成模式已失效，请重新选择。')
  const checked = validateMediaCliInputs(model, mode, prompt, params)
  const remote = p === 'flova' ? await boundCreativeProject(input.projectId, scope) : undefined
  const job: CreativeJob = { id: `creative-${randomUUID()}`, provider: p, scope, projectId: input.projectId, model, remote, prompt,
    createdAt: new Date().toISOString(), status: 'running', stage: 'prepare', error: '', urls: [] }
  fs.mkdirSync(creativeJobDir(p, job.id), { recursive: true }); saveCreativeJob(job)
  background(job, async () => {
    const refs = await materializeMediaCliInputs(checked.refs, job.projectId, creativeJobDir(p, job.id))
    await requireCreativeIdentity(p, scope); assertCreativeGenerationAllowed()
    if (p === 'seko') {
      job.stage = 'submit-plan'; saveCreativeJob(job)
      const result = await sekoRequest(job, 'plan-tasks', { input: prompt })
      job.planTaskId = remoteId(result); job.stage = 'plan'; saveCreativeJob(job)
    } else if (p === 'skywork') {
      job.stage = 'skywork-stream'; saveCreativeJob(job)
      job.sources = [await submitSkywork(job, checked.values, refs.map(r => r.path))]
      job.stage = 'download'; saveCreativeJob(job); await downloadResults(job)
    } else { await startFlovaJob(job); await downloadResults(job) }
  })
  return creativeJobResult(job)
}
async function refreshed(p: CreativeProvider, id: string, projectId: string) {
  let job = readCreativeJob(p, id)
  if (job.provider !== p || job.projectId !== projectId) throw new Error('任务不属于当前项目。')
  await requireCreativeIdentity(p, job.scope)
  if (active.has(id) || ['succeeded', 'failed', 'ready'].includes(job.status)) return job
  if (Date.now() - (job.lastChecked || 0) < (p === 'seko' ? job.storyTaskId ? 60_000 : 20_000 : 5_000)) return job
  // Lock read/refresh against confirmation and concurrent canvas/status polls.
  background(job, async () => {
    job.lastChecked = Date.now(); saveCreativeJob(job)
    if (job.sources?.length) await downloadResults(job)
    else if (p === 'seko') { await refreshSekoJob(job); await downloadResults(job) }
    else if (p === 'flova') { await refreshFlovaJob(job); await downloadResults(job) }
    else if (job.stage === 'skywork-stream') { job.status = 'uncertain'; job.error = '图片请求已中断，官方接口没有任务恢复查询。请先在官网核对结果，避免重复扣费。'; saveCreativeJob(job) }
  })
  await active.get(id)
  job = readCreativeJob(p, id); return job
}
export async function queryCreativeOperation(p: CreativeProvider, input: ProcessOperationInput) {
  const id = String(rec(input.context.providerMeta).task_id || '')
  const job = await refreshed(p, id, input.projectId)
  if (job.status === 'ready' && !active.has(id)) {
    background(job, async () => {
      const urls: string[] = []
      for (const file of job.files || []) {
        if (job.imported?.[file.source]) { urls.push(job.imported[file.source]); continue }
        const root = path.resolve(creativeJobDir(p, id)) + path.sep
        if (!path.resolve(file.path).startsWith(root)) throw new Error('结果文件不在原任务目录中。')
        await requireCreativeIdentity(p, job.scope)
        const saved = input.writeAsset(job.projectId, fs.readFileSync(file.path), path.basename(file.path), file.mime, { kind: 'generated', provider: p, creativeJobId: id, remoteTaskId: job.storyTaskId || job.runId || '', remoteProjectId: job.remote?.id || '' }) as { data?: { url?: string } }
        if (!saved.data?.url) throw new Error('结果导入失败，可重新查询原任务。')
        job.imported = { ...job.imported, [file.source]: saved.data.url }; urls.push(saved.data.url); saveCreativeJob(job)
      }
      if (!urls.length) throw new Error('任务没有可导入的产物。')
      job.urls = urls; job.status = 'succeeded'; job.stage = 'done'; job.error = ''; saveCreativeJob(job)
    })
    await active.get(id)
  }
  return creativeJobResult(readCreativeJob(p, id))
}
export async function creativeJobViews(p: CreativeProvider, projectId: string): Promise<CreativeJobView[]> {
  validProject(projectId); const scope = await requireCreativeIdentity(p)
  const jobs = listCreativeJobs(p, projectId, scope)
  return Promise.all(jobs.map(async saved => {
    const job = await refreshed(p, saved.id, projectId)
    return { id: job.id, createdAt: job.createdAt, prompt: job.prompt, status: job.status, stage: job.stage, error: job.error,
      plan: job.plan, pending: job.pending, canConfirm: job.stage === 'confirm-plan' && job.status === 'waiting', canOpen: p !== 'flova' || Boolean(job.remote?.url) }
  }))
}
export async function confirmSekoPlan(projectId: string, id: string, scope: string) {
  assertCreativeGenerationAllowed()
  if (active.has(id)) throw new Error('任务状态更新中，请稍候。')
  const job = readCreativeJob('seko', id)
  if (job.provider !== 'seko' || job.projectId !== projectId || job.scope !== scope) throw new Error('任务不属于当前项目和连接。')
  await requireCreativeIdentity('seko', job.scope)
  if (active.has(id)) throw new Error('任务状态更新中，请稍候。')
  const current = readCreativeJob('seko', id)
  if (current.stage !== 'confirm-plan' || current.status !== 'waiting' || !current.plan?.docId || current.storyTaskId) throw new Error('该策划已经提交或当前不能确认。')
  // Persist the submission boundary before POST. Unknown outcomes can never be retried by this button.
  current.stage = 'submit-story'; current.status = 'running'; current.error = ''; saveCreativeJob(current)
  background(current, async () => {
    const result = await sekoRequest(current, 'story-tasks', { planDocId: current.plan!.docId })
    current.storyTaskId = remoteId(result); current.stage = 'story'; saveCreativeJob(current)
  })
  await active.get(id)
}
