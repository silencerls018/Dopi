import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { contentTypeFromPath, extensionFromMime } from '../assets/assetPaths'
import { materializeAssetToPath, toUrlList } from './dreaminaInputFiles'
import type { ProcessOperationInput } from './processOperation'
import type { OiioiiModel } from './oiioiiContract'
import { assertOiioiiIdentity, oiioiiIdentity, oiioiiRoot, OiioiiCommandError, runOiioiiCli, type OiioiiIdentity } from './oiioiiProcess'
import { oiioiiCanvases } from './oiioiiService'
import { oiioiiAllowed, oiioiiModelKey, parseOiioiiModel } from './oiioiiSchema'

type Job = { id: string; projectId: string; scope: string; workspaceId: string; kind: OiioiiModel['domain']; modelId: number; taskId: string; status: string; urls: string[]; error: string; imported?: Record<string, string> }
const jobPath = (id: string) => {
  if (!/^oiioii-[0-9a-f-]{36}$/.test(id)) throw new Error('OiiOii 本地任务标识无效。')
  return path.join(oiioiiRoot(), 'jobs', `${id}.json`)
}
const save = (job: Job) => writeJsonFileAtomic(jobPath(job.id), job)
const result = (job: Job) => ({ response: { submit_id: job.id, gen_status: job.status, video_url: job.urls, fail_reason: job.error }, request: { modelId: job.modelId, workspaceId: job.workspaceId } })
const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}

export function oiioiiGenerationArgs(model: OiioiiModel, prompt: string, params: Record<string, unknown>, refs: { image: string[]; video: string[]; audio: string[] }): string[] {
  if (!prompt.trim()) throw new Error('请输入生成描述。')
  const count = refs.image.length + refs.video.length + refs.audio.length
  const contract = model.generation_input_contract
  if (!count && (!contract.prompt_only_supported || String(params.oiioii_reference_mode) === 'true')) throw new Error('该模式需要参考素材，请先连接受支持的参考素材。')
  for (const kind of ['image', 'video', 'audio'] as const) if (refs[kind].length && !contract.media[kind]) throw new Error(`当前 OiiOii 模型不接受 ${kind} 参考素材。`)
  if (refs.image.length < (model.reference_image_count_min || 0) || (typeof model.reference_image_count_max === 'number' && refs.image.length > model.reference_image_count_max)) throw new Error('参考图数量超出当前 OiiOii 模型范围。')
  if (model.domain === 'image' && (refs.image.length > 1 || refs.video.length || refs.audio.length)) throw new Error('当前官方图片 CLI 接口只接受一张源图片。')
  if (model.domain === 'audio' && (refs.image.length && refs.audio.length)) throw new Error('OiiOii 音频生成的图片参考和音频参考不能同时使用。')
  if (model.domain === 'audio' && (refs.image.length > 1 || refs.audio.length > 3 || refs.video.length)) throw new Error('OiiOii 音频生成最多接受一张图片或三段音频参考。')
  const args = model.domain === 'image' ? ['image', refs.image.length ? 'edit' : 'text']
    : model.domain === 'video' ? ['video', refs.image.length === 1 && !refs.video.length && !refs.audio.length ? 'image' : 'generate'] : ['audio', 'generate']
  args.push('--prompt', prompt, '--model-id', String(model.id))
  for (const kind of ['image', 'video', 'audio'] as const) if (refs[kind].length) args.push(`--${kind}`, ...refs[kind])
  if (model.domain !== 'audio') {
    for (const [key, flag] of [['aspect_ratio', '--aspect-ratio'], ['resolution', '--resolution'], ...(model.domain === 'video' ? [['duration', '--duration']] : [])]) {
      const value = params[key]
      if (value !== undefined && value !== null && value !== '') args.push(flag, String(value))
    }
  }
  if (model.domain === 'audio' && model.key === 'suno' && params.instrumental === true) args.push('--instrumental')
  return args
}
async function uploadReferences(params: Record<string, unknown>, projectId: string, identity: OiioiiIdentity) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-oiioii-input-'))
  const refs = { image: [] as string[], video: [] as string[], audio: [] as string[] }
  try {
    for (const kind of ['image', 'video', 'audio'] as const) for (const url of toUrlList(params[`oiioii_${kind === 'image' ? 'images' : kind === 'video' ? 'videos' : 'audios'}`])) {
      if (url.startsWith(`hogi://${kind}/`)) { refs[kind].push(url); continue }
      const { filePath } = await materializeAssetToPath(url, projectId, temp)
      if (!filePath || !fs.existsSync(filePath)) throw new Error('OiiOii 参考素材无法读取。')
      const uploaded = await runOiioiiCli(['upload', 'resource', filePath], identity, 660_000)
      const uri = String(uploaded.uri || uploaded.file_uri || '')
      if (!uri.startsWith(`hogi://${kind}/`)) throw new Error('OiiOii 上传返回了错误的素材类型。')
      refs[kind].push(uri)
    }
    return refs
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
}
export async function startOiioiiOperation(input: ProcessOperationInput) {
  if (!input.projectId) throw new Error('请先打开项目再使用 OiiOii。')
  const identity = oiioiiIdentity(); assertOiioiiIdentity(identity.scope)
  const modelContext = record(input.context.model), request = record(input.context.request), params = record(request.params)
  const selected = parseOiioiiModel(record(modelContext.meta).oiioiiModel)
  if (record(modelContext.meta).oiioiiScope !== identity.scope) throw new Error('OiiOii 账号与模型目录不一致，请先同步模型。')
  if (!selected || oiioiiModelKey(selected) !== modelContext.modelKey) throw new Error('请刷新 OiiOii 模型目录并重新选择模型。')
  const [state, catalog, balance] = await Promise.all([oiioiiCanvases(input.projectId), runOiioiiCli(['inspect', 'models'], identity), runOiioiiCli(['points', 'balance'], identity)])
  if (state.scope !== identity.scope || !state.current || state.missing) throw new Error('请在设置中为当前项目选择可用的 OiiOii 画布。')
  const current = (Array.isArray(catalog.models) ? catalog.models : []).map(parseOiioiiModel).find(row => row?.id === selected.id)
  if (!current || current.domain !== selected.domain || !oiioiiAllowed(current, balance)) throw new Error('当前账号无法使用所选 OiiOii 模型，请刷新目录。')
  const prompt = String(request.prompt || '')
  // Validate reference kinds/counts before uploading any file.
  oiioiiGenerationArgs(current, prompt, params, { image: toUrlList(params.oiioii_images), video: toUrlList(params.oiioii_videos), audio: toUrlList(params.oiioii_audios) })
  const refs = await uploadReferences(params, input.projectId, identity)
  const args = ['--workspace', state.current.id, ...oiioiiGenerationArgs(current, prompt, params, refs)]
  await runOiioiiCli([...args, '--dry-run'], identity)
  assertOiioiiIdentity(identity.scope)
  const job: Job = { id: `oiioii-${randomUUID()}`, projectId: input.projectId, scope: identity.scope, workspaceId: state.current.id,
    kind: current.domain, modelId: current.id, taskId: '', status: 'submitting', urls: [], error: '' }
  save(job)
  try {
    const data = await runOiioiiCli(args, identity, 90_000)
    job.taskId = String(data.local_task_id || data.task_id || '')
    if (!job.taskId) throw new Error('OiiOii 未返回任务标识；请检查官方画布，避免重复生成。')
    // Even an immediately completed submission goes through the same recovery/import path.
    job.status = 'queued'; save(job)
    return result(job)
  } catch (error) {
    const localTask = error instanceof OiioiiCommandError ? error.details.local_task_id : ''
    job.taskId = typeof localTask === 'string' ? localTask : ''
    job.status = 'failed'
    job.error = `OiiOii 提交未完成：${error instanceof Error ? error.message : '未知错误'}${job.taskId ? `。原任务：${job.taskId}` : ''}。请先检查官方任务；应用不会自动再次提交。`
    save(job); return result(job)
  }
}
const queries = new Map<string, Promise<ReturnType<typeof result>>>()
export function queryOiioiiOperation(input: ProcessOperationInput): Promise<ReturnType<typeof result>> {
  const id = String(record(input.context.providerMeta).task_id || '')
  const job = JSON.parse(fs.readFileSync(jobPath(id), 'utf8')) as Job
  // Check ownership before coalescing; another project must never join this promise.
  if (job.projectId !== input.projectId) throw new Error('OiiOii 任务不属于当前项目。')
  const identity = assertOiioiiIdentity(job.scope)
  if (!queries.has(id)) {
    const pending = query(job, input, identity).finally(() => { queries.delete(id) })
    queries.set(id, pending)
  }
  return queries.get(id)!
}
async function query(job: Job, input: ProcessOperationInput, identity: OiioiiIdentity) {
  if (job.urls.length || job.status === 'failed') return result(job)
  const data = await runOiioiiCli(['--workspace', job.workspaceId, 'task', 'status', job.taskId], identity, 90_000)
  const task = record(data.task)
  if (task.workspaceId !== job.workspaceId || (task.mediaType && task.mediaType !== job.kind)) throw new Error('OiiOii 任务返回的工作区或媒体类型不匹配。')
  const status = String(task.status || '')
  if (!['queued', 'running', 'pending', 'processing', 'submitting', 'succeeded', 'failed', 'cancelled'].includes(status)) throw new Error('OiiOii 返回了未知任务状态。')
  if (status === 'succeeded') {
    const uris = toUrlList(task.resourceUris)
    if (!uris.length || uris.some(uri => !uri.startsWith(`hogi://${job.kind}/`))) throw new Error('OiiOii 任务完成但缺少有效结果，可重新查询原任务。')
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-oiioii-result-'))
    try {
      const urls: string[] = []
      for (const [index, uri] of uris.entries()) {
        if (job.imported?.[uri]) { urls.push(job.imported[uri]); continue }
        const destination = path.join(temp, `result-${index}`)
        const resource = await runOiioiiCli(['record', 'open', uri, '--output', destination, '--no-open'], identity, 330_000)
        const localPath = path.resolve(String(resource.path || ''))
        if (!localPath.startsWith(temp + path.sep) || !fs.existsSync(localPath)) throw new Error('OiiOii 下载结果路径无效。')
        const mime = String(resource.mime_type || contentTypeFromPath(localPath))
        if (!mime.startsWith(`${job.kind}/`)) throw new Error('OiiOii 下载结果不是预期的媒体类型。')
        const ext = path.extname(localPath) || `.${extensionFromMime(mime, job.kind === 'image' ? 'png' : job.kind === 'video' ? 'mp4' : 'mp3')}`
        const written = input.writeAsset(job.projectId, fs.readFileSync(localPath), `${job.id}-${index}${ext}`, mime,
          { kind: 'generated', provider: 'oiioii', oiioiiTaskId: job.taskId, oiioiiWorkspaceId: job.workspaceId }) as { data?: { url?: string } }
        if (!written.data?.url) throw new Error('OiiOii 结果导入失败，可重新查询原任务。')
        job.imported = { ...job.imported, [uri]: written.data.url }; save(job)
        urls.push(written.data.url)
      }
      job.urls = urls
    } finally { fs.rmSync(temp, { recursive: true, force: true }) }
  }
  job.status = status; job.error = String(record(task.error).message || '')
  save(job); return result(job)
}
