import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, type CanvasChatActivity, type CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import { canvasWritingFilter } from '../../../../electron/shared/canvasWritingFilter'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { isCrossCanvasNodeReceipt } from './canvasChatReferences'

export const canvasChoicePrompt = (question: string, value: string) => `关于“${question}”：${value}`

/** Small catalogs in previous versions were stored as ordinary host questions. */
export function isCanvasWritingQuestion(activity: CanvasChatActivity) {
  const q = activity.question
  return !!q && (q.writingSkillPicker === true || (activity.toolName === DRAMA_ANALYSIS_TOOL || activity.toolName === ASSET_PROMPT_REWRITE_TOOL) &&
    q.options.some(option => option.id.startsWith('writer-') && option.value.startsWith('本次全剧资产写词使用 promptSkill=')))
}

/** Keep the original batch selection on the actual turn, even after restoring
 * a session. A skill label or an unrelated button cannot supply a new scope. */
export function writingChoiceInstruction(history: readonly WorkbenchAiMessage[], canvasId: string, text: string, choice?: CanvasChoiceReply) {
  if (!choice) return
  const reply = history.at(-1), request = history.at(-2)
  if (request?.role !== 'user' || request.canvasRequest?.canvasId !== canvasId || request.canvasChoice ||
      reply?.role !== 'assistant' || reply.status !== 'done' || reply.id !== choice.messageId || reply.truncated) return
  const question = reply.canvasActivity?.find(a => a.toolName === ASSET_PROMPT_REWRITE_TOOL && a.status === 'done' &&
    a.question?.id === choice.questionId && isCanvasWritingQuestion(a))?.question
  if (!question || question.originCanvasId !== canvasId || question.answer && question.answer !== choice.optionId) return
  const option = question.options.find(o => o.id === choice.optionId)
  if (!option || text !== canvasChoicePrompt(question.prompt, option.value)) return
  const instruction = request.content.trim() + '\n' + text
  if (canvasWritingFilter(instruction)) return instruction
}

/** A resumed provider may see only the button text. Carry the originating request from this canvas. */
export function canvasClarificationHistory(history: WorkbenchAiMessage[], canvasId: string, reply?: CanvasChoiceReply) {
  const steps: Array<{ request: string; question: string }> = []
  for (let i = history.length - 1; i >= 1 && steps.length < 4; i -= 2) {
    const assistant = history[i], user = history[i - 1]
    if (assistant.role !== 'assistant' || user.role !== 'user') break
    const answer = i === history.length - 1 ? reply : history[i + 1]?.canvasChoice
    const activity = assistant.canvasActivity?.slice().reverse().find(entry => entry.question?.originCanvasId === canvasId &&
      !entry.question.directionCanvasId && !entry.question.shotModelPicker &&
      (!answer || answer.messageId === assistant.id && answer.questionId === entry.question.id))
    if (!activity?.question) break
    const { prompt, writingSkillPicker, sourceTitle } = activity.question
    const question = writingSkillPicker && sourceTitle ? (prompt + ' 本次剧本《' + sourceTitle + '》').slice(0, 600) : prompt
    steps.unshift({ request: user.content.slice(0, 4000), question })
    if (!user.canvasChoice) break
  }
  return steps
}

/** Older chats stored the generated answer immediately after its answered card. */
export function selectedCanvasChoice(source: WorkbenchAiMessage | undefined, text: string, choice?: CanvasChoiceReply) {
  if (source?.role !== 'assistant' || (choice && choice.messageId !== source.id)) return
  for (const activity of source.canvasActivity ?? []) {
    const question = activity.question
    if (activity.kind !== 'question' || !question?.answer || (choice && choice.questionId !== question.id)) continue
    const selected = question.options.find(option => option.id === question.answer)
    if (selected && (!choice || selected.id === choice.optionId) && text === canvasChoicePrompt(question.prompt, selected.value)) {
      return { label: selected.label, ...(isCanvasWritingQuestion(activity) && { writingSkillPicker: true }),
        choice: { messageId: source.id, questionId: question.id, optionId: selected.id } }
    }
  }
}

/** Receipts update their original turn in place. Only completed operations yield result cards. */
export function applyCanvasChatActivity(message: WorkbenchAiMessage, incoming: CanvasChatActivity,
  scope: { projectId: string; canvasId: string }): WorkbenchAiMessage {
  const activity = sanitizeCanvasChatActivities([incoming])[0]
  if (!activity) return message
  if (activity.deliveredFile && activity.deliveredFile.projectId !== scope.projectId) return message
  if (activity.pendingFile && (activity.pendingFile.projectId !== scope.projectId || activity.pendingFile.canvasId !== scope.canvasId)) return message
  const references = (activity.references || []).filter(ref => ref.projectId === scope.projectId
    && (!activity.targetCanvasId || ref.kind === 'node' && ref.canvasId === activity.targetCanvasId)
    && (ref.canvasId === scope.canvasId || isCrossCanvasNodeReceipt(activity, ref)))
  const safeActivity = { ...activity, ...(activity.references ? { references } : {}) }
  const rows = message.canvasActivity || []
  const existing = rows.find(row => row.id === activity.id)
  if (existing?.question?.answer && safeActivity.question?.id === existing.question.id
    && safeActivity.question.options.some(option => option.id === existing.question!.answer)) {
    safeActivity.question = { ...safeActivity.question, answer: existing.question.answer }
  }
  // A late start cannot reopen a completed operation.
  if (existing && existing.status !== 'running' && activity.status === 'running') return message
  const canvasActivity = existing ? rows.map(row => row.id === activity.id ? safeActivity : row) : [...rows, safeActivity]
  const canvasReferences = sanitizeCanvasChatReferences([
    ...(message.canvasReferences || []), ...(activity.status === 'done' && activity.kind !== 'notice' ? references : []),
  ])
  return { ...message, canvasActivity, ...(canvasReferences.length ? { canvasReferences } : {}) }
}

/** A turn ending is not proof that every pending tool completed. Retain receipts without inventing success. */
export function settleCanvasChatActivities(message: WorkbenchAiMessage, outcome: 'done' | 'error' | 'cancelled'): WorkbenchAiMessage {
  if (!message.canvasActivity?.some(activity => activity.status === 'running')) return message
  return { ...message, canvasActivity: message.canvasActivity.map(activity => activity.status !== 'running' ? activity : {
    ...activity, status: outcome === 'error' ? 'error' : 'cancelled', finishedAt: Date.now(),
    message: outcome === 'done' ? chatText('未收到完成回执，请查看画布确认', 'No completion receipt. Check the canvas.') : outcome === 'error' ? chatText('本轮执行未完成，请查看画布确认', 'This turn was incomplete. Check the canvas.') : chatText('已停止，已完成的结果仍保留', 'Stopped. Completed results were kept.'),
  }) }
}
