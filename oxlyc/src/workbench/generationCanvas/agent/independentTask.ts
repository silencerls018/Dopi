import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { isDialogueNotice } from '../../../../electron/shared/canvasDialogue'
import { CANVAS_CHAT_ATTACHMENT_TOOL, isCanvasPromptDocument } from '../../../../electron/shared/canvasAttachments'
import { canvasPromptRevision, revisionSubject } from '../../../../electron/shared/canvasPromptRevision'
import { adjustsWriting, referencesProject, turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import { continuesCanvasDocument } from './canvasDocumentContext'
import { canvasScriptRequest } from '../../../../electron/shared/canvasScriptReference'
import { priorDraftInstruction } from './independentDraft'

const canvasDestination = /节点|资产库|资产卡|全剧资产|选中|当前画布|画布上|放到画布|写回|保存到|入库|整理画布|拆分镜|拆资产/u
const scopeDeclaration = /(?:独立|单独)的?(?:任务|对话|请求)|(?:跟|和|与)(?:这张|当前|这个)?画布(?:没(?:有)?(?:任何|什么|一点)?关系|无(?:关|任何关系)|不相关)|(?:不涉及|不关联|不操作|不使用|不读|不用|不要(?:碰|动|读取|关联|使用|操作))(?:这张|当前|这个)?画布|只在聊天(?:框|里|中)(?:处理|完成|改|写|回答|回复)|\b(?:standalone task|unrelated to (?:the )?canvas|independent of (?:the )?canvas)\b/iu
const revisionWords = /(?:提示词|原词|原稿|prompt).{0,20}(?:改|润色|优化|调整|重写)|(?:改|润色|优化|调整|重写|rewrite|revise|edit).{0,22}(?:提示词|原词|原稿|prompt)/iu
const followup = /(?:这条|这段|这份|刚才|刚刚|上面|前面|上条|上一条|上一个|我贴|我发|原稿|原文|继续改|接着改|重新改|按要求|按我说的|直接改|改一下|改吧|照做|其他(?:内容)?(?:都)?保持不变)/u
const sourceLabel = /(?:原稿|原文|原词|原提示词|(?:下面|以下|我发的|我贴的|附上)的?提示词|original prompt)\s*[:：\n]\s*\S/iu
const englishPassage = /\b[a-zA-Z]+(?:[ ,.!’'—-]+[a-zA-Z]+){9,}\b/u
export function asksForIndependentTask(text: string) {
  return text.trim().slice(0, 360).split(/[，,。！!；;\n]/u).some(part => {
    const clause = part.trim()
    return !/(?:不是|并非|取消|关闭|退出|结束|不要开|不做|别用|什么是|为什么|举例|例如|假如|[?？]|[「“《])/u.test(clause) &&
      scopeDeclaration.test(clause)
  })
}

function hasInlinePrompt(text: string) {
  if (!revisionWords.test(text)) return false
  const { command, creates, renders } = turnPurpose(text)
  if (creates || renders || canvasDestination.test(command.split(/(?:原稿|原文|原词|提示词|prompt)\s*[:：]/iu, 1)[0])) return false
  if (sourceLabel.test(text) || /\x60{3}[\s\S]+?\x60{3}/u.test(text)) return true
  if (englishPassage.test(text) && /[\u4e00-\u9fff]/u.test(text)) return true
  if (/(?:提示词|原词|prompt)\s*[:：]\s*\S/iu.test(text)) return true
  // A source paragraph separate from the edit list can be in either language.
  const paragraphs = text.split(/\r?\n\s*\r?\n/u)
  return paragraphs.length > 1 && paragraphs.some(p => p.trim().length >= 75 &&
    !revisionWords.test(p) && !/^\s*\d+[.、]/mu.test(p))
}

function looksLikeOriginal(text: string) {
  return !canvasDestination.test(text) && (sourceLabel.test(text) || englishPassage.test(text) && !revisionWords.test(text))
}

function previousPair(history: readonly Message[], end: number, canvasId: string, documentFollowup = false) {
  const user = history[end - 2], reply = history[end - 1]
  if (user?.role !== 'user' || user.canvasRequest?.canvasId !== canvasId || user.attachmentAction ||
      user.blockingShotTarget || reply?.role !== 'assistant' || reply.status && reply.status !== 'done' || reply.truncated) return
  const activities = reply.canvasActivity?.filter(a => !isDialogueNotice(a) &&
    !(user.canvasRequest?.independent && !documentFollowup && a.toolName === CANVAS_CHAT_ATTACHMENT_TOOL &&
      a.status === 'done' && !a.question && !a.references?.length)) ?? []
  const question = activities.find(a => a.toolName === 'canvas.feedback' && a.status === 'done' &&
    a.question?.promptTarget && a.question.directionCanvasId === canvasId &&
    (!a.question.originCanvasId || a.question.originCanvasId === canvasId) &&
    a.question.options.some(o => o.id === 'library'))?.question
  if (question?.answer) return
  if (documentFollowup) {
    if (user.canvasChoice || user.canvasRequest.operationCanvasId || reply.canvasReferences?.length ||
        activities.some(a => a.status !== 'done' || a.question)) return
    if (!user.canvasRequest.independent && !continuesCanvasDocument(user.content) &&
        !user.attachments?.some(file => file.status === 'ready' && !file.fromWire && isCanvasPromptDocument(file)) &&
        !activities.some(a => a.toolName === CANVAS_CHAT_ATTACHMENT_TOOL)) return
    return { user, question }
  }
  if (!question && (activities.length || reply.canvasReferences?.length)) return
  if (!user.canvasRequest.independent && (user.canvasChoice || !question && (user.nativeSkill || user.attachments?.length))) return
  return { user, question }
}

type Task = { instruction: string; source?: Message }
type Input = {
  text: string; history: readonly Message[]; canvasId: string; enabled?: boolean; fresh?: boolean
  hasSelection?: boolean
}

// A source picker stops dispatch before the model sees the original. Walk only
// adjacent, host-issued source pickers, not arbitrary past chat or assistant prose.
function pendingEdit(input: Input): Task | undefined {
  const { history, canvasId, text } = input
  let source: Message | undefined
  let original: string | undefined
  for (let i = history.length; i >= 2 && i > history.length - 12; i -= 2) {
    const prev = previousPair(history, i, canvasId)
    if (!prev?.question) break
    const request = prev.user.content
    source = prev.user
    if (source.attachments?.length || source.nativeSkill || hasInlinePrompt(request)) break
    if (asksForIndependentTask(request)) continue
    const preceding = previousPair(history, i - 2, canvasId)
    if (preceding && !preceding.question && !preceding.user.canvasRequest?.pinnedNodeId &&
        looksLikeOriginal(preceding.user.content)) original = preceding.user.content
    break
  }
  if (!source) return
  if (!asksForIndependentTask(text) && !original && !hasInlinePrompt(source.content) && !looksLikeOriginal(text)) return
  const parts = [original && !source.content.includes(original) ? original : '',
    !text.includes(source.content) ? source.content : '', text].filter(Boolean)
  return { source, instruction: parts.join('\n\n') }
}

/** Resolve the actual text source before layout, asset matching or node edits.
 * A complete pasted draft takes precedence over a background selection. */
export function independentTask(input: Input): Task | undefined {
  const { text, history, canvasId, enabled, fresh, hasSelection } = input
  const purpose = turnPurpose(text)
  if (!enabled && canvasScriptRequest(text)) return
  if (fresh && text === '请查看这些附件。') return { instruction: text }
  const supplied = /(?:以下|下面|这段|如下).{0,8}(?:剧本|文档|原文)/u.test(text) && (fresh || text.includes('\n'))
  const projectContext = purpose.command.split('，').some(part => !scopeDeclaration.test(part) && referencesProject(part))
  const needsSource = projectContext || purpose.creates || !supplied && hasSelection && /(?:这|所选|当前|选中|连着|引用|根据|参考|按照).{0,8}(?:图|原词|剧本|文字|文档|短片|内容)/u.test(purpose.command)
  // A delivery constraint ("only in chat") must not erase a requested source.
  const explicit = asksForIndependentTask(text) && !needsSource
  // Keep a document follow-up in its original scope, even after a successful
  // tool receipt. Only the document resolver can reissue an attachment.
  if (!enabled && !explicit && !fresh && !needsSource && !purpose.creates && !purpose.renders &&
      !canvasDestination.test(text) && continuesCanvasDocument(text)) {
    const previous = previousPair(history, history.length, canvasId, true)
    if (previous && !previous.question) return previous.user.canvasRequest?.independent ? { instruction: text } : undefined
  }
  if (!explicit && purpose.explanation && /独立任务/u.test(text)) return
  if (purpose.cancelled || purpose.explanation && !/(?:选中|当前|这[张个些]).{0,6}(?:节点|画布|图|资产卡)/u.test(purpose.command))
    return { instruction: text }
  const scriptDelivery = /(?:剧本|脚本|分场|按场|每场|skill).{0,28}(?:写|生成|补齐|制作)(?:视频提示词|视频节点|分镜表)/iu.test(purpose.command) ||
    fresh && /(?:写|生成|补齐|制作)(?:视频提示词|视频节点|分镜表)/u.test(purpose.command)
  if (purpose.textTask && !needsSource && !scriptDelivery && !/分场|按场|每场|第.{1,5}集|[0-9]-[0-9]|拆资产|分镜表|站位图|按.{0,18}skill/iu.test(purpose.command))
    return { instruction: text }
  if (hasInlinePrompt(text)) return { instruction: text }
  if (!fresh && !canvasDestination.test(text) && revisionWords.test(text)) {
    const revision = canvasPromptRevision(text)
    if (revision && !revision.write && (!revision.source || revision.source === 'chat')) {
      const instruction = priorDraftInstruction(text, history, hasInlinePrompt)
      if (instruction) return { instruction }
    }
  }
  const previous = fresh ? undefined : previousPair(history, history.length, canvasId)
  // A follow-up is often an answer, a constraint or a new detail with no verb.
  // Keep an established text conversation in chat unless the user asks for
  // an operation or supplies a new source. A failed draft grants no tools.
  const prior = history.at(-2), response = history.at(-1)
  const interrupted = response?.role === 'assistant' && (response.truncated || response.status === 'cancelled' || response.status === 'error')
  if (!fresh && !needsSource && !purpose.creates && !purpose.renders && !canvasDestination.test(text) &&
      prior?.role === 'user' && prior.canvasRequest?.canvasId === canvasId && prior.canvasRequest.independent &&
      !prior.attachmentAction && !prior.canvasChoice && !prior.blockingShotTarget && !prior.canvasRequest.operationCanvasId &&
      (previous && !previous.question || interrupted && !prior.nativeSkill && !prior.attachments?.length) &&
      text.trim().length <= 300 && !/[\r\n]|脚本|文件|文档|附件|上传|下载|导入|导出|图像|图片|画面|视频|镜头|剧本|素材|资产|动画|音乐|音频|场次|角色卡|连线|任务|进度|工具|模型|技能|开工|运行|执行|保存|排版|清空|删|生成|出图|生图|画一|渲染|发布|写入|填进|加到|放到|建一|创建|新建|查询|状态|完成了|好了吗|检查|工作区|[编代]码|\b(?:skill|file|image|video|script|generate|render|delete|save|create|edit|execute|run|tool|project|workspace)\b/iu.test(text))
    return { instruction: text }
  if (previous?.question && (looksLikeOriginal(text) || text.length < 500 &&
      (explicit || !canvasDestination.test(text) && (followup.test(text) || /^继续[。！! ]*$/u.test(text))))) {
    const pending = pendingEdit(input)
    if (pending) return pending
  }
  if (previous && !previous.question && !canvasDestination.test(text)) {
    const last = previous.user
    if (!last.canvasRequest?.pinnedNodeId && looksLikeOriginal(last.content) && revisionWords.test(text) && !text.includes(last.content))
      return { instruction: last.content + '\n\n' + text }
    if (last.canvasRequest?.independent && !purpose.creates && !purpose.renders && !needsSource &&
        (adjustsWriting(text) ||
          /^(?:请|帮我|那|就|再)*(?:继续|接着|续写|重写|再来|来一|写一|写成|换成|改成|换一|给我.{0,8}版本|照这个|按刚才|用刚才|把它|把上面|读完)/u.test(text)))
      return { instruction: text }
    if ((last.canvasRequest?.independent || asksForIndependentTask(last.content)) && !purpose.renders && !purpose.creates && !needsSource &&
        (revisionWords.test(text) || followup.test(text) || looksLikeOriginal(text))) return { instruction: text }
  }
  // A deictic edit with no selected or named canvas object belongs to the
  // conversation. Let the model ask for missing text instead of listing nodes.
  if (!hasSelection && !previous?.question && !canvasDestination.test(text) && revisionWords.test(text)) {
    const revision = canvasPromptRevision(text)
    if (revision && !revision.write && (!revision.source || revision.source === 'chat') && !revisionSubject(text))
      return { instruction: text }
  }
  if (enabled || explicit) return { instruction: text }
}
