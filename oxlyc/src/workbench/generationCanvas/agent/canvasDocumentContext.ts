import { CANVAS_CHAT_ATTACHMENT_TOOL, priorCanvasDocuments, type CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import type { CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

// A document handle lets a tool read the file or start a breakdown. Keep old
// messages visible, but don't grant every later turn access to every upload.
export function canvasDocumentContext(history: WorkbenchAiMessage[], text: string, current: CanvasAssistantAttachment[],
  projectId: string, canvasId: string, choice?: CanvasChoiceReply) {
  const previous = history.at(-1)
  const reply = choice && previous?.role === 'assistant' && previous.id === choice.messageId
    ? previous.canvasActivity?.find(a => a.question?.id === choice.questionId && a.question.originCanvasId === canvasId &&
      a.question.options.some(option => option.id === choice.optionId))?.question : undefined
  const request = text.trim().split(/\r?\n/u, 1)[0]
  const pasted = !reply && (/\n\s*\S/u.test(text.trim()) || /(?:剧本|正文|原文|分镜|脚本)[：:]\s*\S/u.test(request))
  const fresh = !reply && (current.length > 0 || pasted)
  const empty = { documents: [] as CanvasAssistantAttachment[], fresh }
  const earlier = /(?:之前|先前|前面|刚才|上次|上一[份个条轮]|原来|此前).{0,14}(?:文档|附件|文件|剧本|原稿)|(?:previous|earlier|last)\s+(?:file|document|attachment|script)/iu.test(request)
  const candidates = priorCanvasDocuments(history, current, projectId, canvasId)
  if (!candidates.length) return empty

  // A named file can be compared with a new upload. Never use a mention
  // embedded in the pasted body as an instruction to reopen another file.
  const named = candidates.filter(file => request.includes(file.fileName) && !current.some(item => item.fileName === file.fileName))
  if (named.length) return { documents: named, fresh }
  if (fresh && !earlier) return empty
  const continuing = /继续|接着|续读|下一页|剩下|上文|原文|附件|文档|这个文件|这份|只拆清单|只拆资产清单|promptSkill=|\b(?:continue|resume|next page|this document)\b/iu.test(request)
  const answering = previous?.role === 'assistant' && previous.canvasActivity?.some(a =>
    a.question?.originCanvasId === canvasId && !a.question.answer && a.question.writingSkillPicker)
  if (!earlier && !reply && !continuing && !answering) return empty

  // Continue only the latest batch. A new subject, including a pasted script
  // between the upload and this turn, ends implicit access to that batch.
  for (let i = history.length - 1; i >= 0; i--) {
    const user = history[i]
    if (user.role !== 'user') continue
    if (user.attachments?.length) {
      const documents = priorCanvasDocuments([user], current, projectId, canvasId)
      if (!documents.length && earlier) continue
      return { documents: reply?.sourceTitle ? documents.filter(file => file.fileName === reply.sourceTitle) : documents, fresh }
    }
    if (earlier) continue
    const read = history[i + 1]?.canvasActivity?.some(a => a.toolName === CANVAS_CHAT_ATTACHMENT_TOOL && a.status === 'done')
    if (!user.canvasChoice && (!read || /\n\s*\S/u.test(user.content.trim()))) break
  }
  return empty
}
