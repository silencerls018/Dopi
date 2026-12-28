import { asksForIndependentTask, independentTask } from './independentTask'
import { priorCanvas, recallRequest } from './canvasChatRecall'
import { previousPromptSave } from './promptReceiptRecall'
import { templateWritingReply } from './templateWritingReply'

const currentCanvas = /(?:当前|这[个张幅块]|现在的)画布|\b(?:this|current) canvas\b/iu
const operation = /改|换|优化|调整|编辑|写|填|放|加|建|连|查|看|找|列|读|有哪些|有什么|有多少|整理|排列|移动|删|移除|清空|生成|出图|生图|处理|操作|继续|\b(?:edit|change|update|read|list|find|delete|organize)\b/iu

/** A canvas mentioned in a quotation or in a pasted draft is not a destination. */
export function previousOperation(text: string) {
  const request = text.trim().split(/[\r\n]|\x60{3}|(?:原稿|原文|原词|提示词|prompt)\s*[:：]/iu, 1)[0]
    .replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/gu, '')
  if (!priorCanvas.test(request) || asksForIndependentTask(request) || recallRequest(request)) return false
  const clauses = request.split(/[,，。；;！!]/u).filter(part => !/(?:不要|不用|不许|禁止|别|不是|并非|无需|不可|不动|不改|不要再|do not|don't)/iu.test(part))
  const intent = clauses.join('，')
  if (!priorCanvas.test(intent) || !operation.test(intent)) return false
  if (currentCanvas.test(intent)) return 'mixed'
  return true
}

export const missingPrevious = '没有可用的上一张画布，请先打开目标画布。'
export const mixedTargets = '涉及两张画布，请说明要修改哪一张。'

type Request = Parameters<typeof independentTask>[0] & {
  previousCanvasId: string | null
  operationCanvasId?: string
  linked?: boolean
  /** A retry or queued message must never acquire a different destination. */
  saved?: boolean
}

export function conversationScope(input: Request) {
  const previous = !input.enabled && previousOperation(input.text)
  if (previous === 'mixed') return { notice: mixedTargets }
  if (previous) {
    const operationCanvasId = input.saved ? input.operationCanvasId : input.previousCanvasId
    if (!operationCanvasId || operationCanvasId === input.canvasId) return { notice: missingPrevious }
    return { operationCanvasId }
  }
  if (input.operationCanvasId) return { notice: missingPrevious }
  if (!input.enabled && templateWritingReply(input)) return {}
  // Queries about prior turns must reach the scoped, read-only recall path even
  // when their wording would otherwise look like ordinary conversation.
  if (!input.enabled && !input.fresh && (recallRequest(input.text) || previousPromptSave(input))) return {}
  // A question about the immediately preceding canvas answer stays with that
  // canvas. The explanation classifier still enforces read-only access.
  const user = input.history.at(-2), reply = input.history.at(-1)
  if (!input.enabled && !input.fresh && user?.role === 'user' && user.canvasRequest?.canvasId === input.canvasId &&
      !user.canvasRequest.independent && !user.canvasRequest.operationCanvasId && reply?.role === 'assistant' &&
      reply.status === 'done' && !reply.truncated && /^(?:为什么(?:这样|这么做|会这样)?|怎么回事|解释一下|why)[呢啊呀?？!！。.\s]*$/iu.test(input.text.trim()))
    return {}
  // An explicit node reference supplies a source even when it carries no file.
  // A prior standalone chat must not silently take this turn away from the node.
  return { independent: independentTask(input.linked ? { ...input, fresh: true } : input) }
}
