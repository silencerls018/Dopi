import { CANVAS_CHAT_ATTACHMENT_TOOL, priorCanvasDocuments, type CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import { asksForCanvasFile } from '../../../../electron/shared/canvasFileRequest'
import type { CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from '../../../../electron/shared/dramaAnalysisTool'
import { isSubtitleDocument } from '../../../../electron/shared/scriptFiles'
import { designPair, followsDesignPair, wantsDesignPair } from '../../../../electron/shared/drama/designSources'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

// A short delivery request can follow a text-only answer that didn't call
// the reader again. Don't carry that access through an arbitrary new task.
const fileReference = /这(?:个|份)文件(?!夹)|^(?:请|麻烦)?你?就?(?:直接)?(?:把|给我|发我|发给我|导出)?(?:一份|一个)?(?:修改后的|优化后的|新的)?(?:文件|原件)(?:给我|发我|发给我)?(?:就行|呢|啊|吧|呗)?[。！？!?.]*$/u
const deliveryVerb = /^(?:请|麻烦)?你?(?:帮我|给我)?(?:直接|现在|就|再)?(?:给我|发我|发给我|发|生成|导出|另存|保存|提供|输出|转成)(?:一份|一个|个|为|成)?\s*|^(?:please )?(?:send|give|export|save) (?:me )?(?:the |this |that )?/iu
const deliveryObject = /^(?:改好|翻译后|校对后|优化后|修改后|刚才|上面|新)?的?(?:台词文件|文本文件|文档|附件|文件|下载链接|txt|markdown|md|csv|json|file|document|attachment)(?:给我|发我|发给我)?(?:就行|呢|啊|吧|呗)?[。！？!?.]*$/iu
const subtitleFollowup = /时间码|(?:字幕|台词)时间轴|(?:这[个份条]?|刚才的|原|核对|校对|修正|导出|给我)字幕|\b(?:srt|vtt|ssa|timecodes?|subtitles?)\b|\.ass\b/iu
const pastedSource = /\n\s*\S|(?:剧本|正文|原文|分镜|脚本)[：:]\s*\S/u

// Asking for an unrelated new file doesn't grant access to an old upload.
function fileFollowup(text: string) {
  if (fileReference.test(text)) return true
  return deliveryObject.test(text.replace(deliveryVerb, '')) && asksForCanvasFile(text)
}

export function continuesCanvasDocument(text: string) {
  const request = text.trim()
  return !pastedSource.test(request) && (fileFollowup(request) || subtitleFollowup.test(request))
}

// A document handle lets a tool read the file or start a breakdown. Keep old
// messages visible, but don't grant every later turn access to every upload.
export function canvasDocumentContext(history: WorkbenchAiMessage[], text: string, current: CanvasAssistantAttachment[],
  projectId: string, canvasId: string, choice?: CanvasChoiceReply, independent = false): {
    documents: CanvasAssistantAttachment[]; fresh: boolean; implicit?: true
  } {
  const previous = history.at(-1)
  const reply = choice && previous?.role === 'assistant' && previous.id === choice.messageId
    ? previous.canvasActivity?.find(a => a.question?.id === choice.questionId && a.question.originCanvasId === canvasId &&
      a.question.options.some(option => option.id === choice.optionId))?.question : undefined
  const request = text.trim().split(/\r?\n/u, 1)[0]
  const pasted = !reply && pastedSource.test(text.trim())
  const fresh = !reply && (current.length > 0 || pasted)
  const empty = { documents: [] as CanvasAssistantAttachment[], fresh }
  const earlier = /(?:之前|先前|前面|刚才|上次|上一[份个条轮]|原来|此前).{0,14}(?:文档|附件|文件|剧本|原稿)|(?:previous|earlier|last)\s+(?:file|document|attachment|script)/iu.test(request)
  const inCanvas = (message: WorkbenchAiMessage) => !message.canvasRequest ? !independent :
    message.canvasRequest.canvasId === canvasId && !!message.canvasRequest.independent === independent && !message.canvasRequest.operationCanvasId
  // Even an exact filename cannot bridge an intervening canvas task.
  let start = 0
  if (independent) {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === 'user' && !inCanvas(history[i])) { start = i + 1; break }
    }
  }
  const candidates = priorCanvasDocuments((start ? history.slice(start) : history).filter(inCanvas), current, projectId, canvasId)
  if (!candidates.length) return empty

  // A multi-line answer about the two documents can include production notes.
  // Only keep the immediately discussed pair; never reopen unrelated older files.
  const answer = text.trim().replace(/^关于“[^\r\n]{1,600}”：/u, '')
  const combined = wantsDesignPair(answer)
  if (!current.length && (combined || followsDesignPair(answer)) && !/(?:^|\n)\s*(?:第\s*\d+\s*场|场\s*\d+|SC\d+|INT\.|EXT\.|(?:剧本|原文|正文)[：:])/iu.test(answer)) {
    const users = history.filter(message => message.role === 'user').slice(-2)
    const last = users.at(-1)
    const upload = last?.attachments?.length ? last : users[0]
    if (last && upload && inCanvas(last) && inCanvas(upload) &&
        (combined || wantsDesignPair(last.content)) && (last === upload || wantsDesignPair(last.content))) {
      const documents = priorCanvasDocuments([upload], [], projectId, canvasId)
      const pair = designPair(documents.map(file => ({ title: file.fileName, file })))
      if (pair) {
        if (last !== upload && last.content.length <= 1600) pair.design.file.designBrief = last.content.trim()
        return { documents, fresh: false }
      }
    }
  }

  // A named file can be compared with a new upload. Never use a mention
  // embedded in the pasted body as an instruction to reopen another file.
  const named = candidates.filter(file => request.includes(file.fileName) && !current.some(item => item.fileName === file.fileName))
  if (named.length) return { documents: named, fresh }
  // A follow-up choice can omit the file name the user just confirmed. Retain
  // only that named script, never the other attachments or a disconnected wire.
  const selected = reply?.options.find(option => option.id === choice?.optionId)
  const prior = history.at(-2)
  if (!independent && !current.length && selected && text.endsWith(selected.value) && /拆解|拆资产|资产清单/u.test(selected.value) &&
      prior?.role === 'user' && prior.canvasChoice && inCanvas(prior) && !prior.attachments?.length) {
    const prompt = history.at(-3)
    const previousChoice = prior.canvasChoice
    const question = prompt?.role === 'assistant' && prompt.id === previousChoice.messageId
      ? prompt.canvasActivity?.find(item => item.question?.originCanvasId === canvasId &&
        item.question.id === previousChoice.questionId)?.question : undefined
    const confirmed = question?.options.find(option => option.id === previousChoice.optionId)
    const tasks = new Set(previous?.canvasActivity?.filter(item => item.toolName === DRAMA_ANALYSIS_TOOL &&
      item.status === 'done' && isDramaTaskId(item.dramaTaskId)).map(item => item.dramaTaskId))
    if (tasks.size === 1 && confirmed && prior.content.endsWith(confirmed.value) && /拆解|拆资产|资产清单/u.test(confirmed.value)) {
      const scripts = candidates.filter(file => confirmed.value.includes(file.fileName))
      if (new Set(scripts.map(file => file.fileName)).size === 1) return { documents: scripts, fresh }
    }
  }
  if (fresh && !earlier) return empty
  if (independent && !earlier && previous?.role === 'assistant' &&
      (previous.truncated || previous.status && previous.status !== 'done')) return empty
  const continuing = fileFollowup(request) || /继续|接着|续读|下一页|剩下|上文|原文|附件|文档|这份|只拆清单|只拆资产清单|promptSkill=|\b(?:continue|resume|next page|this document)\b/iu.test(request)
  const answering = previous?.role === 'assistant' && previous.canvasActivity?.some(a =>
    a.question?.originCanvasId === canvasId && !a.question.answer && a.question.writingSkillPicker)
  let subtitlesOnly = !earlier && !reply && !answering && !continuing && subtitleFollowup.test(request)
  if (!earlier && !reply && !continuing && !answering && !subtitlesOnly) return empty

  // Continue only the latest batch. A new subject, including a pasted script
  // between the upload and this turn, ends implicit access to that batch.
  for (let i = history.length - 1; i >= 0; i--) {
    const user = history[i]
    if (user.role !== 'user') continue
    if (!inCanvas(user)) break
    if (user.attachments?.length) {
      const documents = priorCanvasDocuments([user], current, projectId, canvasId)
        .filter(file => !subtitlesOnly || isSubtitleDocument(file.fileName, file.contentType))
      if (!documents.length && earlier) continue
      // "原文" or "继续" alone can't displace a specifically requested scene of the live project script.
      return { documents: reply?.sourceTitle ? documents.filter(file => file.fileName === reply.sourceTitle) : documents, fresh,
        ...(!earlier && !reply && documents.length > 0 && { implicit: true as const }) }
    }
    if (earlier) continue
    const read = history[i + 1]?.canvasActivity?.some(a => a.toolName === CANVAS_CHAT_ATTACHMENT_TOOL && a.status === 'done')
    const instruction = user.content.trim()
    if (!user.canvasChoice && pastedSource.test(instruction)) break
    if (!user.canvasChoice && !read) {
      if (subtitleFollowup.test(instruction)) subtitlesOnly = true
      else if (!fileFollowup(instruction)) break
    }
  }
  return empty
}
