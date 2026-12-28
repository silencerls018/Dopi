import { deliveredCanvasFile } from '../../../../../electron/shared/canvasChat'
import { parseShotBlockingModelChoice } from '../../../../../electron/shared/shotBlockingModelChoice'
import type { ConversationThread } from '../../../ai/conversationThreads'
import type { WorkbenchAiMessage } from '../../../ai/workbenchAiTypes'
import { completedCanvasActions } from '../../agent/canvasTaskOutcome'
import { pendingShotModelQuestion } from '../../agent/pendingShotModelQuestion'
import { petCueLabel, petQuestions, petWorkCue, petWorkLabel, petWorkPhase } from './petWork'

export type PetAgentStatus = {
  phase: 'working' | 'waiting' | 'done' | 'reply' | 'error' | 'queued'
  label: string
  threadId: string
  messageId?: string
  running: boolean
}
type Summary = Pick<PetAgentStatus, 'phase' | 'label'>

/** Use the same host receipts as the assistant's delivery checks. A finished
 * text response, a pending render and a committed canvas change are distinct. */
export function petResultSummary(message: WorkbenchAiMessage, en: boolean): Summary | undefined {
  if (message.role !== 'assistant' || !['done', 'error'].includes(message.status ?? '')) return
  const fail: Summary = { phase: 'error', label: en ? 'Incomplete' : '本轮未完成' }
  if (message.status === 'error' || message.truncated) return fail
  const { done, counts, latest, incomplete } = completedCanvasActions(message.canvasActivity ?? [])
  const events = [...latest.values()]
  if (incomplete.size || events.some(row => row.status === 'running' || row.status === 'cancelled')) return fail
  if (events.some(row => row.status === 'error' && (row.kind || !done.size))) return fail
  const jobs = events.filter(row => row.toolName === 'oxlyc_generate' || row.toolName === 'oxlyc_generation_task')
  const delivered = new Set<string>()
  let submitted = false
  // Resolve only with a subsequent delivery of the same node in the same
  // project and canvas. A prior result or a reference to the input is insufficient.
  for (let i = jobs.length - 1; i >= 0; i--) {
    const job = jobs[i], pending = job.pendingGeneration
    if (pending && !delivered.has(JSON.stringify([pending.projectId, pending.canvasId, pending.nodeId]))) submitted = true
    if (job.status !== 'done') continue
    for (const ref of job.references ?? []) {
      if (ref.kind !== 'node') continue
      const key = JSON.stringify([ref.projectId, ref.canvasId, ref.id])
      if (ref.delivery?.type === 'unavailable' && !delivered.has(key)) return fail
      if (ref.delivery && ref.delivery.type !== 'unavailable') delivered.add(key)
    }
  }
  if (submitted) return { phase: 'queued', label: en ? 'Submitted' : '已提交生成' }
  const saved = (zh: string, english: string): Summary => ({ phase: 'done', label: en ? english : zh })
  if (done.has('generated')) return saved('素材已生成', 'Media ready')
  if (done.has('published')) return saved('资产库已更新', 'Library updated')
  if (done.has('prompt')) return saved('资产提示词已保存', 'Prompts saved')
  if (done.has('layout')) return saved('画布已整理', 'Canvas organized')
  if (done.has('edited') && events.some(row => row.status === 'done' && row.toolName === 'oxlyc_set_node_prompt' &&
    (!row.mutation || row.mutation.state === 'applied'))) {
    const count = counts.edited ?? 0
    const onlyPrompts = events.every(row => !row.mutation || row.mutation.state !== 'applied' ||
      !row.mutation.edited?.length || row.toolName === 'oxlyc_set_node_prompt')
    if (onlyPrompts) return saved(count > 1 ? count + ' 条提示词已写入' : '提示词已写入', 'Prompts saved')
  }
  if (done.has('created')) return saved('节点已创建', 'Nodes created')
  if (done.has('deleted')) return saved('节点已删除', 'Nodes removed')
  if (done.has('connected') || done.has('disconnected')) return saved('连线已更新', 'Links updated')
  if (done.size) return saved('画布已更新', 'Canvas updated')
  if (events.some(row => deliveredCanvasFile(row))) return saved('文件已交付', 'File ready')
  if (events.some(row => row.status === 'done' && row.promptPreview)) return { phase: 'reply', label: en ? 'Preview ready' : '有新预览' }
  if (message.content.trim() || message.canvasReferences?.length || events.length)
    return { phase: 'reply', label: en ? 'New reply' : '有新回复' }
}

export type TaskInput = {
  thread: ConversationThread; projectId: string; canvasId: string; en: boolean
  shared: boolean; liveCanvasId?: string
}

export function petThreadStatus({ thread, projectId, canvasId, en, shared, liveCanvasId }: TaskInput): PetAgentStatus | undefined {
  const { messages, id: threadId } = thread
  const scope = { threadId, running: false }
  const live = liveCanvasId === canvasId
  const queue = thread.canvasQueue?.filter(row => row.canvasId === canvasId) ?? []
  let i = messages.length - 1
  while (i >= 0 && messages[i].role !== 'user') i--
  const origin = messages[i]?.canvasRequest?.canvasId
  const current = !origin || origin === canvasId
  const tail = current && messages.at(-1)?.role === 'assistant' ? messages.at(-1) : undefined
  if (current && (!liveCanvasId || live) && tail) {
    const question = petQuestions(messages, i, canvasId, !shared || live).find(({ question }) =>
      !queue.some(row => row.canvasChoice?.questionId === question.id && row.state !== 'held'))
    if (question) {
      const q = question.question
      const label = q.writingSkillPicker ? (en ? 'Choose a skill' : '待选写词技能') :
        q.promptTarget ? (en ? 'Choose a target' : '待选修改对象') : (en ? 'Your choice' : '等你选择')
      return { ...scope, phase: 'waiting', label, messageId: question.message.id }
    }
    const shot = pendingShotModelQuestion(messages, canvasId, !shared, projectId)
    if (shot && !queue.some(row => row.state !== 'held' && parseShotBlockingModelChoice(row.text)[shot.spec.phase]))
      return { ...scope, phase: 'waiting', label: en ? 'Choose model' : '待选站位模型', messageId: shot.messageId }
  }
  if (live) {
    const cue = petWorkCue(tail, true, false)
    const label = cue ? petCueLabel(cue, en) : petWorkLabel(petWorkPhase(tail, true, false), en)
    return { threadId, running: true, phase: 'working', label, messageId: tail?.id }
  }
  const row = queue.find(item => item.state !== 'editing')
  if (row?.state === 'held') return { ...scope, phase: 'error', label: en ? 'Queue paused' : '队列已暂停' }
  if (row) return { ...scope, phase: 'queued', label: en ? 'Queued' : '排队中' }
  if (!thread.canvasUnread?.length) return
  for (let j = messages.length - 1; j > 0; j--) {
    const reply = messages[j]
    if (messages[j - 1].canvasRequest?.canvasId !== canvasId || !thread.canvasUnread.includes(reply.id)) continue
    const summary = petResultSummary(reply, en)
    if (summary) return { ...scope, ...summary, messageId: reply.id }
  }
}
