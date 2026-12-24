import type { CanvasChatQuestion, CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { canvasPromptRevision, isRevisionStatus, promptSource, revisionSubject, type PromptSource } from '../../../../electron/shared/canvasPromptRevision'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

type Target = { source: PromptSource; nodeId?: string }

function chosenTarget(question: CanvasChatQuestion | undefined, choice?: CanvasChoiceReply): Target | undefined {
  if (!question?.promptTarget || choice?.questionId !== question.id) return
  const option = question.options.find(item => item.id === choice.optionId)
  if (option?.id.startsWith('node:')) return { source: 'canvas', nodeId: option.id.slice(5) }
  if (option?.id === 'library' || option?.id === 'canvas') return { source: option.id }
}

// Only follow the current revision. Never take a permission to write or generate from history.
function recentRevision(history: readonly WorkbenchAiMessage[], canvasId: string) {
  const requests: string[] = []
  let target: Target | undefined
  for (let i = history.length - 1; i >= 0 && requests.length < 4; i--) {
    const row = history[i]
    if (row.role === 'assistant') {
      if (row.canvasReferences?.some(ref => ref.canvasId !== canvasId) ||
          row.canvasActivity?.some(a => a.question?.directionCanvasId && a.question.directionCanvasId !== canvasId || a.feedbackCanvasId && a.feedbackCanvasId !== canvasId)) break
      continue
    }
    if (row.canvasRequest && row.canvasRequest.canvasId !== canvasId || row.attachments?.length || row.nativeSkill) break
    const replyTo = row.canvasChoice
    const sourceCard = replyTo && history[i - 1]?.id === replyTo.messageId
      ? history[i - 1]?.canvasActivity?.find(a => a.question?.id === replyTo.questionId)?.question : undefined
    const answer = sourceCard?.directionCanvasId === canvasId ? chosenTarget(sourceCard, row.canvasChoice) : undefined
    const revision = canvasPromptRevision(row.content)
    if (!answer && !revision && !isRevisionStatus(row.content)) break
    target ??= answer || (revision?.source ? { source: revision.source } : undefined)
    if (revision && !answer && !row.canvasChoice) requests.unshift(row.content.slice(0, 2000))
  }
  return { requests, target }
}

function targetQuestion(canvasId: string, candidates: readonly GenerationCanvasNode[]): CanvasChatQuestion {
  const nodes = candidates.slice(0, 5).map((node, i) => ({
    id: 'node:' + node.id,
    label: (node.kind === 'video' ? '视频节点 · ' : '画布节点 · ') + (node.title.trim() || '未命名 ' + (i + 1)),
    value: '请用画布节点「' + node.title + '」的原提示词。',
  }))
  return { id: crypto.randomUUID(), directionCanvasId: canvasId, promptTarget: true,
    prompt: '你想改哪一处的提示词？',
    options: [{ id: 'library', label: '全剧资产库的资产提示词', value: '请用全剧资产库里对应资产卡的原提示词。' },
      ...(nodes.length ? nodes : [{ id: 'canvas', label: '画布节点的提示词', value: '请在画布上定位我要改词的节点。' }])] }
}

export function resolvePromptRevision(text: string, nodes: readonly GenerationCanvasNode[], selected: string[], canvasId: string,
  previous?: CanvasChatQuestion, history: readonly WorkbenchAiMessage[] = [], choice?: CanvasChoiceReply, attachedId?: string) {
  const pending = previous?.promptTarget && previous.directionCanvasId === canvasId ? previous : undefined
  const answer = chosenTarget(pending, choice)
  const revision = canvasPromptRevision(text)
  const freeSource = pending && promptSource(text)
  const available = nodes.filter(n => !!n.prompt?.trim() || !!n.result?.provenance?.prompt)
  const typedNodes = pending && !choice ? available.filter(n => n.title.trim() === text.trim()) : []
  if (!revision && !answer && !freeSource && !typedNodes.length) return
  // Existing explicitly scoped writes go through the project's versioned writing / node-edit tools.
  if (revision?.write && revision.source && !pending) return
  const prior = recentRevision(history, canvasId)
  const requestedSource = revision?.source || freeSource
  const explicit = answer ?? (typedNodes.length === 1 ? { source: 'canvas' as const, nodeId: typedNodes[0].id }
    : requestedSource ? { source: requestedSource } : undefined)
  const followup = pending || /(?:现有|刚才|上面|前面|上一|还是|不是让你|按照|结合我的需求)|^(?:把)?(?:这段|这个)?(?:提示词|原词)|^(?:重新写|重写|改下)(?:一下)?(?:提示词|原词)[。！ ]*$/u.test(text)
  let target = explicit || (followup ? prior.target : undefined)
  const named = available.filter(n => n.title.trim() && text.includes(n.title.trim()))
  const selection = available.filter(n => selected.includes(n.id))
  const attached = available.find(n => n.id === attachedId)
  const pointsAtSelection = /选中|所选|选区|这[张个条段](?:图|视频|镜头|节点|提示词|原词)|该节点|当前节点/u.test(text) ||
    selection.length === 1 && /(?:修改|优化|调整|润色|改写|更新|写回)节点(?:的|里的?)?(?:原词|提示词)/u.test(text)
  const referenced = attached && !named.some(n => n.id !== attached.id) && (pointsAtSelection || /提示词|原词|prompt/iu.test(text))
  if (!explicit && pointsAtSelection && !attached && named.length === 1) target = { source: 'canvas', nodeId: named[0].id }
  if (!answer && (!target || target.source === 'canvas' && !target.nodeId) && (referenced || pointsAtSelection && selection.length === 1 && !named.length))
    target = { source: 'canvas', nodeId: referenced ? attached.id : selection[0].id }
  const subject = [text, ...(followup ? [...prior.requests].reverse() : [])].map(revisionSubject).find(Boolean)
  const matches = named.length ? named : subject ? available.filter(n => n.title.includes(subject) || n.prompt?.includes(subject)) : []
  const candidates = matches.length ? matches : selection.length ? selection : available
  const node = target?.source === 'canvas' ? (target.nodeId ? available.find(n => n.id === target.nodeId)
    : candidates.length === 1 && (matches.length || pointsAtSelection) ? candidates[0] : undefined) : undefined
  const needsChoice = !target || (target.source === 'canvas' && (target.nodeId && !node || !node && candidates.length > 1 && !answer))
  // Without a name match or a selection, the first nodes on the board are
  // unrelated to this request. Offer the source types instead.
  const question = needsChoice ? targetQuestion(canvasId, matches.length ? matches : selection) : undefined
  const sourceHint = target?.source === 'library'
    ? '本轮原词来自全剧资产库。用 oxlyc_asset_prompt_rewrite 的 read_card 读取已核实的目标卡。多张卡都匹配时先等待用户选择。'
    : target?.source === 'canvas' ? node ? '本轮只读取用户指定的画布节点：' + JSON.stringify({ nodeId: node.id, title: node.title })
      : '本轮原词来自画布节点。读取画布核对目标；多个节点相符时用 oxlyc_ask_user 列出实际节点供选择。'
    : target?.source === 'chat' ? '本轮使用用户提供的原词。' : ''
  const reference = [sourceHint, (answer || pending || followup) && prior.requests.length
    ? '用户先前对这次改词的要求：\n' + prior.requests.join('\n') : ''].filter(Boolean).join('\n\n')
  return { mode: 'prompt' as const, target: node, targets: node ? [node] : [], source: target?.source,
    question, competingNodes: !target && matches.length > 0, context: text, reference }
}
