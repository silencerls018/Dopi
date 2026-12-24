import { assetFeedbackMode, isCardFeedback, isCardImageGeneration } from '../../../../electron/shared/canvasAssetFeedback'
import { explicitImageContinuation } from '../../../../electron/shared/canvasImageRequest'
import type { CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { cardChoiceAnswer } from './cardChoiceAnswer'
import { cardRequestText, feedbackCardSubject } from './feedbackCardSubject'

export function waitingForName(message: WorkbenchAiMessage | undefined, canvasId: string) {
  return message?.role === 'assistant' && (!message.status || message.status === 'done') && !message.truncated
    && message.canvasActivity?.some(a => a.toolName === 'canvas.feedbackCard' && a.status === 'done'
      && a.feedbackCanvasId === canvasId && a.cardNameRequested)
}

export function cardPicker(message: WorkbenchAiMessage | undefined, canvasId: string) {
  if (!waitingForName(message, canvasId)) return
  return message?.canvasActivity?.find(a => a.toolName === 'canvas.feedback' && a.status === 'done' &&
    a.question?.promptTarget && a.question.directionCanvasId === canvasId &&
    (!a.question.originCanvasId || a.question.originCanvasId === canvasId))?.question
}

/** Only local, unanswered card lookups form a chain. Old conversations may
 * have several failed name searches without parentUserId or a question UI. */
export function assetCardFollowup(history: readonly WorkbenchAiMessage[], canvasId: string, text: string, choice?: CanvasChoiceReply, projectId?: string) {
  const previous = history.at(-1)
  if (!previous || !waitingForName(previous, canvasId)) return
  const picker = cardPicker(previous, canvasId)
  const request = history.at(-2)
  const source = request?.canvasRequest?.parentUserId
    ? history.find(row => row.id === request.canvasRequest?.parentUserId && row.canvasRequest?.canvasId === canvasId) : request
  const hint = source && feedbackCardSubject(cardRequestText(source.content))?.name
  const typed = !choice && !picker?.answer ? cardChoiceAnswer(text, picker?.options ?? [], projectId, hint) : undefined
  const option = choice ? choice.messageId === previous.id && picker?.id === choice.questionId
    ? picker.options.find(row => row.id === choice.optionId && (!picker.answer || picker.answer === row.id) &&
      text === '关于“' + picker.prompt + '”：' + row.value) : undefined
    : typed?.option
  if (choice ? !option : !typed) return
  if (option && option.value !== '所指资产卡「' + option.label + '」[' + option.id + ']') return
  const selection = { answer: option?.value ?? '我指的是' + typed?.name, option, name: typed?.name }
  for (let i = history.length - 2; i >= Math.max(0, history.length - 16); i -= 2) {
    const user = history[i]
    if (user.role !== 'user' || user.canvasRequest?.canvasId !== canvasId || user.attachmentAction || user.nativeSkill ||
        user.canvasChoice || user.canvasRequest.independent || user.canvasRequest.operationCanvasId || user.canvasRequest.task?.stage.startsWith('choose')) return
    if (user.canvasRequest.parentUserId && explicitImageContinuation(user.content)) {
      const original = history.slice(0, i).find(m => m.role === 'user' && m.id === user.canvasRequest?.parentUserId)
      if (original?.canvasRequest?.canvasId === canvasId && isCardImageGeneration(original.content) &&
          original.attachments?.length === 1 && !original.attachments[0].fromWire && original.attachments[0].kind === 'image')
        return { user: original, mode: 'cardGenerate' as const, ...selection }
      return
    }
    const mode = assetFeedbackMode(user.content, true)
    if (isCardFeedback(mode)) return { user, mode, ...selection }
    const prior = history[i - 1]
    if (user.attachments?.length || !waitingForName(prior, canvasId) ||
        !cardChoiceAnswer(user.content, cardPicker(prior, canvasId)?.options ?? [], projectId, hint)) return
  }
}
