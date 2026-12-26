import { assetFeedbackMode, isAssetPromptReturnOnly, isCardFeedback, isFeedbackFollowup } from '../../../../electron/shared/canvasAssetFeedback'
import { assetCardFollowup, waitingForName } from './assetCardFollowup'
import type { CanvasChatQuestion, CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { promptSource } from '../../../../electron/shared/canvasPromptRevision'
import { resolvePromptRevision } from './promptRevisionTarget'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

function namesVisual(text: string, node: GenerationCanvasNode) {
  const base = node.title.trim().replace(/[-－]\d+$/, '')
  return !!base && text.includes(base)
}

/** User statements carry scope. An assistant's mistaken claim about a generated image or edited shot cannot change it. */
export function priorVisualRequests(history: readonly WorkbenchAiMessage[], canvasId: string, visual: readonly GenerationCanvasNode[] = []): string[] {
  const requests: string[] = []
  for (let i = history.length-1; i >= 0 && requests.length < 8; i--) {
    const message = history[i]
    if (message.role !== 'user') {
      if (message.canvasReferences?.some(ref => ref.canvasId !== canvasId) || message.canvasActivity?.some(a =>
        a.question?.directionCanvasId && a.question.directionCanvasId !== canvasId || a.feedbackCanvasId && a.feedbackCanvasId !== canvasId)) break
      continue
    }
    if (message.canvasRequest && message.canvasRequest.canvasId !== canvasId || message.attachments?.length || message.nativeSkill) break
    if (!assetFeedbackMode(message.content, true, false, visual.some(node => namesVisual(message.content, node)))
      && !isFeedbackFollowup(message.content) && !/所指资产卡「[^」]+」/u.test(message.content)) break
    requests.unshift(message.content)
  }
  return requests.some(request => !isFeedbackFollowup(request)) ? requests : []
}

export function canvasAssetFeedback(text: string, nodes: readonly GenerationCanvasNode[], selected: string[], canvasId: string, previous?: CanvasChatQuestion, history: readonly WorkbenchAiMessage[] = [], choice?: CanvasChoiceReply, attachedId?: string, projectId?: string) {
  const cardReply = assetCardFollowup(history, canvasId, text, choice, projectId)
  // A rejected answer is a fresh request. Do not reclassify it as a visual
  // direction or recover a write permission from the previous card request.
  const last = history.at(-1)
  if (!cardReply && (waitingForName(last, canvasId) || last?.canvasActivity?.some(a => a.toolName === 'canvas.publishImage' && a.question) ||
      previous?.options.some(o => o.value.startsWith('所指资产卡「')))) {
    previous = undefined
    history = []
  }
  const visual = nodes.filter(node => node.kind !== 'video' && node.result?.type !== 'video' && (['image', 'asset', 'character', 'scene', 'keyframe'].includes(node.kind) || node.result?.type === 'image' || selected.includes(node.id) && node.prompt?.trim()))
  const question = previous?.directionCanvasId === canvasId ? previous : undefined
  const buttonAnswer = !!question && text.startsWith('关于“' + question.prompt + '”：')
  const previousRequests = cardReply ? [cardReply.user.content] : priorVisualRequests(history, canvasId, visual)
  const shortFollowup = previousRequests.length > 0 && isFeedbackFollowup(text)
  const revision = cardReply ? undefined : resolvePromptRevision(text, nodes, selected, canvasId, previous, history, choice, attachedId)
  const suppliedCardName = !!cardReply
  const family = visual.filter(node => namesVisual(text, node))
  const referenced = family.length > 0 || !!attachedId && visual.some(node => node.id === attachedId)
  let mode = buttonAnswer || shortFollowup || suppliedCardName ? 'prompt' as const
    : assetFeedbackMode(text, !!visual.length || !!previousRequests.length, !!question, referenced)
  if (!mode && (question?.promptTarget || revision?.source === 'chat' || (revision?.unresolved || revision?.target) && !promptSource(text))) mode = revision?.mode
  if (!mode) return
  const previousCard = [...previousRequests].reverse().map(request => assetFeedbackMode(request, true)).find(item => item === 'cardDraft' || item === 'cardWrite')
  if (cardReply) mode = cardReply.mode
  else if (mode === 'prompt' && revision?.source !== 'canvas' && revision?.source !== 'chat' && (previousCard || revision?.source === 'library')) mode = 'cardDraft'
  if (isAssetPromptReturnOnly(text) && mode === 'cardWrite') mode = 'cardDraft'
  const names = visual.filter(node => node.title.trim() && text.includes(node.title.trim()))
  const named = names.filter(node => !names.some(other => other.title !== node.title && other.title.includes(node.title)))
  const pinned = visual.find(node => node.id === (question?.directionNodeId ?? attachedId))
  const candidates = named.length ? named : pinned ? [pinned] : family.length ? family : visual.filter(node => selected.includes(node.id))
  // If the user names a character with multiple numbered pictures, prefer the selected version from that family.
  const related = !buttonAnswer && !pinned && family.length > 1 && !named.some(node => /[-－]\d+$/.test(node.title)) ? family : candidates
  const selectedMatches = related.filter(node => selected.includes(node.id))
  const targets = selectedMatches.length === 1 ? selectedMatches : related.length ? related
    : visual.length === 1 && /这[张版]|这个(?:人物|角色|场景|道具|节点)|原词|我.{0,3}提示词/.test(text) ? visual : []
  const explicitCard = isCardFeedback(mode)
  const unresolvedSource = mode === 'prompt' && (!buttonAnswer || !!question?.promptTarget) && !suppliedCardName && !!revision?.unresolved
  const target = explicitCard ? undefined : revision?.target ?? (!unresolvedSource && !revision?.source && targets.length === 1 ? targets[0] : undefined)
  const reference = [previousRequests.length > 0 && '同一段视觉反馈中用户此前的原话：' + JSON.stringify(previousRequests),
    question && !buttonAnswer && '上一问：' + question.prompt,
    targets.length > 0 && '相关画布节点（按 ID 核实原文和版本）：' + JSON.stringify(targets.slice(0, 12).map(n => ({ nodeId: n.id, title: n.title }))),
    targets.length > 1 && '有多个候选版本，结合原话和上下文核对。'].filter(Boolean).join('\n\n')
  const fullReference = [reference, revision?.reference].filter(Boolean).join('\n\n')
  const requests = mode === 'cardGenerate' && !cardReply ? [text] : [...previousRequests, cardReply?.answer ?? text]
  return { mode, context: [text, fullReference].filter(Boolean).join('\n\n'), reference: fullReference, target, targets, requests, cardReply,
    unresolvedSource, competingNodes: !!revision?.competingNodes, source: revision?.source, suppliedCardName: !!suppliedCardName }
}
