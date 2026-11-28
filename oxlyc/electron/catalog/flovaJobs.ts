import { cliArray as list, cliRecord as rec } from './mediaCliContract'
import { FlovaError, runFlova } from './flovaCli'
import { requireCreativeIdentity } from './creativeMediaService'
import { saveCreativeJob, type CreativeJob } from './creativeMediaJobStore'
import { assertCreativeGenerationAllowed } from './creativeMediaApi'

export function applyFlovaResult(job: CreativeJob, data: Record<string, unknown>) {
  if (data.project_id && String(data.project_id) !== job.remote?.id || data.conversation_id && String(data.conversation_id) !== job.conversationId) throw new Error('Flova 返回了其他项目或会话的结果。')
  if (typeof data.stream_chat_id === 'string') job.runId = data.stream_chat_id
  if (typeof data.project_url === 'string' && job.remote) job.remote.url = data.project_url
  job.pending = list(data.pending_actions)
  if (job.pending.length) { job.status = 'waiting'; job.stage = 'flova-review'; job.error = ''; saveCreativeJob(job); return }
  if (data.status === 'failed' || data.status === 'cancelled') { job.status = 'failed'; job.error = 'Flova 任务未完成，请查看官方项目记录。'; saveCreativeJob(job); return }
  if (data.terminal !== true) { job.status = 'running'; saveCreativeJob(job); return }
  const artifacts = list(data.assistant_messages).flatMap(message => list(rec(message).artifacts)).map(rec)
    .filter(a => a.media_type === job.model.kind && a.status === 'success')
  job.sources = [...new Set(artifacts.map(a => typeof a.resource_url === 'string' ? a.resource_url : '').filter(Boolean))]
  // Only final run artifacts count; never collect arbitrary assets from the whole remote project.
  if (!job.sources.length) {
    job.status = 'waiting'; job.stage = 'flova-review'; job.error = '该轮已结束，但没有返回请求类型的成品。请打开官方项目查看结果。'
  } else { job.status = 'running'; job.stage = 'download'; job.error = '' }
  saveCreativeJob(job)
}
export async function startFlovaJob(job: CreativeJob) {
  await requireCreativeIdentity('flova', job.scope)
  // Every canvas task gets a separate conversation in the user-selected project.
  const conversation = await runFlova(['conversation', 'create', job.remote!.id, '--title', `Dopi ${job.id}`])
  const id = String(conversation.conversation_id || rec(conversation.conversation).conversation_id || rec(conversation.conversation).id || '')
  if (!id) throw new Error('Flova 未返回新会话标识，尚未发送生成请求。')
  job.conversationId = id; job.stage = 'flova-run'; saveCreativeJob(job)
  const key = String(job.model.raw.key)
  const content = `Create exactly one ${job.model.kind} asset for this request. Use the model key ${JSON.stringify(key)}. If this model cannot be used, ask the user; do not substitute a different model. Do not create a full film, export a timeline, or generate extra variants. Return the final asset in this run's artifacts. Respect all approval checkpoints.\n\nUser request:\n${job.prompt}`
  await requireCreativeIdentity('flova', job.scope); assertCreativeGenerationAllowed()
  let stderrBuffer = ''
  try {
    const result = await runFlova(['run', job.remote!.id, '--conversation-id', id, '--content', content, '--timeout', '18000'], {
      timeoutMs: 18_010_000,
      onStderr: chunk => {
        stderrBuffer = (stderrBuffer + chunk).slice(-64_000)
        const handle = /(?:^|\n)\s*(?:\[[^\]]+\]\s*)?stream_chat_id=([\w-]+)/.exec(stderrBuffer)
        if (handle && job.runId !== handle[1]) { job.runId = handle[1]; saveCreativeJob(job) }
      },
    })
    applyFlovaResult(job, result)
  } catch (error) {
    if (error instanceof FlovaError && error.data.stream_chat_id) { job.runId = String(error.data.stream_chat_id); saveCreativeJob(job) }
    throw error
  }
}
export async function refreshFlovaJob(job: CreativeJob) {
  if (!job.remote || !job.conversationId) {
    job.status = 'uncertain'; job.error = 'Flova 会话标识未保存，请在原项目核对记录；不会自动发送新的创作任务。'; saveCreativeJob(job); return
  }
  await requireCreativeIdentity('flova', job.scope)
  // After an external decision, current points to its continuation in this task's own conversation.
  if (!job.runId || job.status === 'waiting') {
    const current = await runFlova(['run', 'current', job.remote.id, '--conversation-id', job.conversationId])
    if (typeof current.stream_chat_id !== 'string' || !current.stream_chat_id) return
    job.runId = current.stream_chat_id; saveCreativeJob(job)
  }
  const args = [job.remote.id, '--conversation-id', job.conversationId, '--stream-chat-id', job.runId!]
  const status = await runFlova(['run', 'status', ...args])
  if (status.stream_chat_id && status.stream_chat_id !== job.runId) throw new Error('Flova 返回了其他任务的状态。')
  if (status.terminal === true) applyFlovaResult(job, await runFlova(['run', 'result', ...args]))
  else { job.status = 'running'; job.error = ''; saveCreativeJob(job) }
}
