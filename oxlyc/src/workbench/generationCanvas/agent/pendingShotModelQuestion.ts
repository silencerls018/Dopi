import type { CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import { parseShotBlockingModelChoice, requestedShotModelPhase } from '../../../../electron/shared/shotBlockingModelChoice'
import { isShotModelSelectionFollowup, type ShotModelPickerSpec } from '../../../../electron/shared/shotModelPicker'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

/** Older host cards persisted five canonical choices and a request to fetch a later page. */
export function shotQuestionSpec(question: CanvasChatQuestion): ShotModelPickerSpec | undefined {
  if (question.shotModelPicker) return question.shotModelPicker
  if (!question.options.some(option => Object.keys(parseShotBlockingModelChoice(option.value)).length)) return
  const phase = requestedShotModelPhase(question.prompt, question.options, false)
  if (phase) return { phase }
}

const pageReply = /^(?:关于“[^\r\n]+”：)?请继续列出站位(?:首图|垫图改图)模型，从第 \d+ 项开始。$/u
const isChoiceTurn = (m: WorkbenchAiMessage) => m.role === 'user' && !m.attachments?.length && !m.nativeSkill &&
  (!m.canvasChoice || m.canvasChoice.optionId === 'more') &&
  !Object.keys(parseShotBlockingModelChoice(m.content)).length &&
  (isShotModelSelectionFollowup(m.content) || pageReply.test(m.content))

/** Hermes shared older chats across canvases. A plan or completed bound-image tool
 * is evidence of the canvas only while all intervening turns concern this choice. */
function legacyShotCanvas(messages: WorkbenchAiMessage[], questionIndex: number, projectId: string) {
  for (let i = questionIndex - 1; i >= 0; i--) {
    const row = messages[i]
    if (row.status === 'cancelled') return
    if (row.role === 'user') {
      if (!isChoiceTurn(row)) return
      continue
    }
    const activities = row.canvasActivity || []
    const anchor = activities.some(item => item.status === 'done' && (item.shotBlockingPlan ||
      item.toolName === 'oxlyc_generate' && !item.kind && item.blockingForVideoNodeId))
    if (anchor) {
      const references = [...(row.canvasReferences || []), ...activities.flatMap(item => item.references || [])]
      if (references.some(ref => ref.projectId !== projectId)) return
      const canvases = new Set([...references.map(ref => ref.canvasId), ...activities.flatMap(item =>
        [item.targetCanvasId, item.shotBlockingPlan?.canvasId].filter((id): id is string => !!id))])
      return canvases.size === 1 ? [...canvases][0] : undefined
    }
    // Disallow unrelated work between the last blocking receipt and this question.
    if (row.canvasReferences?.length || activities.some(item => item.question
      ? !shotQuestionSpec(item.question) || item.question.answer && item.question.answer !== 'more'
      : item.toolName !== 'oxlyc_list_models')) return
  }
}

export function pendingShotModelQuestion(messages: WorkbenchAiMessage[], canvasId: string, scopedThread: boolean, projectId = '') {
  const followups: string[] = []
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.role === 'user') {
      if (!isChoiceTurn(message)) return
      followups.push(message.content)
      continue
    }
    if (message.status === 'cancelled') return
    // A later question or an actual image delivery ends the older choice.
    const activity = message.canvasActivity?.filter(item => item.question || item.status === 'done' &&
      (item.blockingForVideoNodeId || item.toolName === 'oxlyc_generate')).at(-1)
    const question = activity?.question
    if (!activity) continue
    if (!question) return
    const spec = shotQuestionSpec(question)
    if (!spec || question.answer && question.answer !== 'more') return
    const sourceCanvas = question.shotModelCanvasId || question.directionCanvasId || activity.targetCanvasId
    if (sourceCanvas ? sourceCanvas !== canvasId : !scopedThread && (!projectId || legacyShotCanvas(messages, index, projectId) !== canvasId)) return
    // A vendor request can precede the old card that ignored it.
    const before: string[] = []
    for (let prev = index - 1; prev >= 0; prev--) {
      const row = messages[prev]
      if (row.role !== 'user') {
        if (row.canvasActivity?.some(a => a.question && !shotQuestionSpec(a.question))) break
        continue
      }
      if (!isChoiceTurn(row)) {
        if (/站位|垫图改图/u.test(row.content) && !Object.keys(parseShotBlockingModelChoice(row.content)).length) before.push(row.content)
        break
      }
      before.push(row.content)
    }
    return { messageId: message.id, question, spec, before: before.reverse(), after: followups.reverse() }
  }
}
