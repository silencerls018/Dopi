import type { CanvasChatQuestion, CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { canvasPromptRevision } from '../../../../electron/shared/canvasPromptRevision'
import { isAssetPromptReturnOnly } from '../../../../electron/shared/canvasAssetFeedback'
import { canvasAssetFeedback } from './assetFeedback'
import { waitingForName } from './assetCardFollowup'
import { writingChoiceInstruction } from './canvasChatMessages'

type Message = WorkbenchAiMessage
type Task = {
  projectId?: string
  text: string
  canvasId: string
  nodes: readonly GenerationCanvasNode[]
  selected: string[]
  attachedId?: string
  history: readonly Message[]
  choice?: CanvasChoiceReply
  fresh?: boolean
}

/** Look up the actual question, even if several failed button replies now follow it. */
function matchedQuestion(history: readonly Message[], canvasId: string, choice?: CanvasChoiceReply) {
  const index = choice ? history.findIndex(row => row.id === choice.messageId) : history.length - 1
  const row = history[index], user = history[index - 1]
  if (row?.role !== 'assistant' || user?.role !== 'user' || user.canvasRequest && user.canvasRequest.canvasId !== canvasId) return
  const question = row.canvasActivity?.filter(item => item.question &&
    (!choice || item.question.id === choice.questionId && item.question.options.some(o => o.id === choice.optionId))).at(-1)?.question
  if (!question || !choice && question.answer || question.directionCanvasId !== canvasId ||
    question.originCanvasId && question.originCanvasId !== canvasId) return
  return { question, user, index }
}

// Only follow stored user-message links within this thread. Do not turn the
// assistant's output, tool records or a different canvas into instructions.
function authoredRequest(history: readonly Message[], start: Message, canvasId: string) {
  const lines: string[] = []
  let current: Message | undefined = start
  for (let depth = 0; current && depth < 8; depth++) {
    if (current.role !== 'user' || current.canvasRequest && current.canvasRequest.canvasId !== canvasId) break
    if (!current.canvasChoice && !current.attachmentAction) lines.unshift(current.content)
    const parentId: string | undefined = current.canvasRequest?.parentUserId
    if (!parentId) break
    current = history.slice(0, history.indexOf(current)).find(row => row.id === parentId)
  }
  return [...new Set(lines)].join('\n')
}

function sourceAnswer(text: string, question: CanvasChatQuestion, choice?: CanvasChoiceReply) {
  return !!choice || question.options.some(o => o.label === text.trim()) ||
    /^(?:就|请|我)?(?:用|选|改|是|从|看|按|指的是)?(?:这个|当前|选中|上面|那[个张])?(?:全剧)?(?:资产库|资产卡|画布|视频节点|图片节点|节点)/u.test(text.trim())
}

function writeFollowup(text: string) {
  return /^(?:你|请|帮我|给我|麻烦|那|就|把它|把上面这版|把这版|直接|现在|可以|能不能|确认|按这个|按刚才的|\s)*(?:填(?:进|里|上|到|入)|写(?:进|入|回)|应用到|更新到|保存到)(?:去|面|里|这个|原|当前|视频|图片|画布|节点|提示词|吧|行吗|可以吗|好[吗的]|了|中|上|就行|[，。!！?？\s])*$/u.test(text)
}

/** A persistent assistant wire supplies a default. An explicit selection
 * or a unique, named prompt destination in this turn takes precedence. */
export function promptSelection(text: string, nodes: readonly GenerationCanvasNode[], selected: string[]) {
  if (/选中|所选|选区|\bselected\b/iu.test(text)) return selected
  const revision = canvasPromptRevision(text)
  if (!revision?.write || revision.source !== 'canvas') return
  const matches = nodes.filter(node => {
    const title = node.title.trim()
    return title && [title, '「' + title + '」', '“' + title + '”'].some(name =>
      text.includes(name + '节点') || text.includes(name + '这个节点') || text.includes('节点' + name + '的'))
  })
  if (matches.length) return matches.length === 1 ? [matches[0].id] : []
}

function pendingWrite(task: Task) {
  const { history, canvasId, text, selected, nodes, attachedId } = task
  if (task.choice || task.fresh || isAssetPromptReturnOnly(text)) return
  const last = history.at(-1), user = history.at(-2)
  if (writeFollowup(text) && user?.role === 'user' && user.canvasRequest?.canvasId === canvasId &&
      user.canvasRequest.revisionNodeId && last?.role === 'assistant' && (!last.status || last.status === 'done') &&
      !last.truncated && !last.canvasActivity?.some(a => a.question || a.status === 'error' || a.status === 'cancelled')) {
    const { revisionNodeId: nodeId, backgroundSelectedNodeId } = user.canvasRequest
    if (attachedId ? attachedId !== nodeId : selected.some(id => id !== nodeId && id !== backgroundSelectedNodeId))
      return { error: '引用已改变，请明确要写入哪一个节点。' }
    if (!nodes.some(n => n.id === nodeId)) return { error: '原改词节点已被移除，请重新指定。' }
    const request = authoredRequest(history, user, canvasId)
    if (request) return { edit: { nodeId, request }, parent: user }
  }
  const revision = canvasPromptRevision(text)
  if (selected.length !== 1 || !revision?.write || revision.source === 'library' || revision.source === 'chat') return
  const node = nodes.find(n => n.id === selected[0])
  if (!node || /其他画布|子项目|所有节点|全部节点|批量|复制|移动|重命名|改名|排版|连线|分组/u.test(text) ||
      nodes.some(n => n.id !== node.id && n.title?.trim() && text.includes(n.title.trim()))) return
  return { edit: { nodeId: node.id, request: text } }
}

export function canvasPromptTask(task: Task) {
  const { text, history, canvasId, choice, attachedId, nodes, selected } = task
  const writing = !task.fresh && writingChoiceInstruction(history, canvasId, text, choice)
  if (writing) return { instruction: writing }
  const bound = matchedQuestion(history, canvasId, choice)
  const answering = bound && (choice || !task.fresh && (!attachedId || bound.user.canvasRequest?.pinnedNodeId === attachedId))
  const question = answering ? bound.question : undefined
  const context = answering ? history.slice(0, bound.index + 1) : attachedId || task.fresh || choice ? [] : history
  if (choice && !bound && choice.optionId.startsWith('node:') && history.some(row =>
    row.id === choice.messageId && row.canvasActivity?.some(item => item.question?.promptTarget))) {
    return { error: '原改词问题已不属于当前画布，请重新指定节点。', instruction: text }
  }
  const write = pendingWrite(task)
  const feedback = write?.parent ? undefined : canvasAssetFeedback(text, nodes, selected, canvasId, question, context, choice, attachedId, task.projectId)
  const cardReply = feedback?.cardReply
  const cardQuestion = bound && waitingForName(history[bound.index], canvasId)
  if (choice && cardQuestion && (task.fresh || !cardReply || bound.index !== history.length - 1))
    return { error: '这次选卡已经过期，请回到最新消息重新指定。', instruction: text }
  if (cardReply) {
    return { feedback, instruction: cardReply.user.content, parentUserId: cardReply.user.id,
      cardImages: cardReply.user.attachments?.filter(file => file.kind === 'image' && !file.fromWire) }
  }
  const parent = bound && !cardQuestion && question && feedback && (!question.promptTarget || sourceAnswer(text, question, choice)
    || question.promptTarget && feedback.source && !canvasPromptRevision(text)
    || feedback.unresolvedSource && /^(?:提示词|原词|重写|重新写|照刚才|按刚才)/u.test(text)) ? bound.user : write?.parent
  const prior = feedback && parent ? authoredRequest(history, parent, canvasId) : ''
  const instruction = prior && prior !== text ? '本次改词的原始要求（按原话逐项执行，仅在本轮授权范围内操作）：\n'
    + prior + '\n\n用户本次补充或选择的原稿来源：\n' + text : text
  const promptEdit = !feedback ? write?.edit : undefined
  const revisionNodeId = feedback?.mode === 'prompt' && !feedback.unresolvedSource ? feedback.target?.id : undefined
  return { feedback, instruction, promptEdit, error: write?.error, parentUserId: parent?.id, revisionNodeId }
}
