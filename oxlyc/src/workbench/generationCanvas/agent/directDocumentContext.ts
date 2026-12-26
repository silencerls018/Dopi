import { canvasBreakdownRequest, requestsBreakdownDraft, usesChatScript } from '../../../../electron/capabilityCore/canvasBreakdownRequest'
import { isBreakdownSourceReply } from '../../../../electron/capabilityCore/canvasBreakdownSource'
import { CANVAS_CHAT_ATTACHMENT_TOOL, priorCanvasDocuments } from '../../../../electron/shared/canvasAttachments'
import type { CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { recallRequest } from './canvasChatRecall'
import { startsNewTopic } from './directCanvasHistory'

const previousDocument = /(?:之前|先前|前面|刚才|刚刚|上次|上一[份个条轮]|原来|此前|上面|上传的?|这[一二两三四五六七八九十几\d]*份).{0,18}(?:文档|附件|文件(?!夹)|剧本|原稿|脚本)|(?:previous|earlier|last|uploaded)\s+(?:file|document|attachment|script)/iu
const reading = /(?:继续|接着|往下|重新|再)(?:帮我|给我)?(?:读|看完|阅读)|(?:这[一二两三四五六七八九十几\d]*份|这部)?(?:剧本|脚本|文档|附件)(?:里|中|的内容|后面|前面|有几|一共|总共)|\b(?:keep reading|next page)\b/iu
const contextQuestion = /(?:上下文|最早的?记录|聊天记录|记忆).{0,50}(?:多少|多长|看到|记得|忘|[？?])|(?:多少|多长|看到|记得|忘).{0,30}(?:上下文|最早的?记录|聊天记录)/u
const decline = /(?:不用|别用|不要用|忽略|忘掉|不看|别看|不参考|不使用|不要读|不再用|不再看)[^，。！？,!?]{0,16}(?:附件|文档|剧本|脚本|文件|上文|上次|刚才|之前|这份|那份)/u

function breakdown(text: string) {
  return usesChatScript(text) && (!!canvasBreakdownRequest(text) || requestsBreakdownDraft(text))
}

/** The attachment reader can be used in chat, whereas the breakdown tool
 * requires a project turn. Bridge only a continuous discussion of one upload.
 * This never promotes an old file to a current attachment or a node target. */
export function directDocumentContext(history: readonly Message[], text: string, projectId: string, canvasId: string,
  vendorKey: string, choice?: CanvasChoiceReply) {
  const request = text.trim()
  if (!request || request.length > 500 || /[\r\n]|(?:剧本|正文|原文|分镜|脚本)[：:]\s*\S/u.test(request) ||
      startsNewTopic(request) || decline.test(request) || !usesChatScript(request)) return
  const last = history.at(-1)
  const picker = last?.role === 'assistant' ? last.canvasActivity?.find(a => a.question?.writingSkillPicker &&
    a.question.originCanvasId === canvasId && (choice ? last.id === choice.messageId &&
      a.question.id === choice.questionId && a.question.options.some(o => o.id === choice.optionId) : !a.question.answer))?.question : undefined
  if (choice && !picker) return
  const explicit = previousDocument.test(request)
  const readingMore = reading.test(request)
  const start = breakdown(request)
  const choosing = last?.role === 'assistant' && last.status === 'done' && last.canvasActivity?.some(a =>
    a.toolName === DRAMA_ANALYSIS_TOOL && a.status === 'done' && !a.dramaTaskId && !a.question)
  if (!start && !explicit && !readingMore && !choosing && !picker) return

  const intervening: Message[] = []
  for (let i = history.length - 1; i >= 0; i--) {
    const user = history[i]
    if (user.role !== 'user') continue
    const scope = user.canvasRequest
    if (scope?.canvasId !== canvasId || scope.directVendorKey !== vendorKey || scope.operationCanvasId ||
        user.attachmentAction || user.blockingShotTarget || scope.pinnedNodeId) return
    const reply = history[i + 1]
    if (reply?.role !== 'assistant' || reply.status === 'pending') return
    if (user.attachments?.length) {
      const documents = priorCanvasDocuments([user], [], projectId, canvasId)
      if (!documents.length) return
      const sources = documents.map(file => ({ title: file.fileName }))
      const selected = isBreakdownSourceReply(request, sources)
      if (!explicit && !readingMore && !start && !selected && !picker) return
      if (!explicit && !picker && !reply.canvasActivity?.some(a => a.toolName === CANVAS_CHAT_ATTACHMENT_TOOL && a.status === 'done') &&
          user.content.trim() !== '请查看这些附件。' && !breakdown(user.content)) return
      if (intervening.some(turn => !isBreakdownSourceReply(turn.content, sources))) return
      const named = documents.filter(file => request.includes(file.fileName))
      const batch = picker?.sourceTitle ? documents.filter(file => file.fileName === picker.sourceTitle)
        : named.length && !selected ? named : documents
      return { documents: batch, fresh: false, ...(!explicit && !named.length && { implicit: true as const }) }
    }
    const message = user.content.trim()
    if (startsNewTopic(message) || user.nativeSkill || /[\r\n]/u.test(message) || decline.test(message)) return
    const read = reply.canvasActivity?.some(a => a.toolName === CANVAS_CHAT_ATTACHMENT_TOOL && a.status === 'done')
    if (!read && !breakdown(message) && !previousDocument.test(message) && !reading.test(message) &&
        !contextQuestion.test(message) && !recallRequest(message)) {
      // Only a real source question can make a short ordinal a continuation.
      if (!history[i - 1]?.canvasActivity?.some(a => a.toolName === DRAMA_ANALYSIS_TOOL && a.status === 'done' && !a.dramaTaskId)) return
      intervening.push(user)
    }
  }
}
