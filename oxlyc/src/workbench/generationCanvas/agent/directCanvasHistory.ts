import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { isDialogueNotice, type CanvasDialoguePair } from '../../../../electron/shared/canvasDialogue'
import { canvasExcerpt } from './canvasChatRecall'

const restart = /^(?:请|我们|现在|这次|先|好了|那)*\s*(?:换个话题|另一个话题|新的?任务[：:]|全新任务|(?:不(?:要|用)|别|忽略|忘掉)(?:再)?(?:参考|使用|沿用|管|看)?(?:之前|上面|刚才|前面|上次|此前|上文|历史|以前|上一个|上一轮|所有历史)|new topic\b|start over\b|ignore (?:the )?(?:previous|prior) (?:chat|messages|context)\b)/iu
export const startsNewTopic = (text: string) => restart.test(text.trim().slice(0, 100))

/** Called before any inference, including draft, document, target and explicit recall.
 * A different API provider must not acquire the previous provider's inputs by default. */
export function conversationContext<T extends readonly Message[]>(messages: T, text: string, vendorKey?: string): T | Message[] {
  if (startsNewTopic(text)) return []
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'user') continue
    if (vendorKey && message.canvasRequest?.directVendorKey !== vendorKey) {
      let start = i + 1
      while (start < messages.length && messages[start].role !== 'user') start++
      return messages.slice(start)
    }
    if (startsNewTopic(message.content)) return messages.slice(i)
  }
  return messages
}

function usable(user: Message, reply: Message, chat: boolean, direct: boolean) {
  if (reply.status !== 'done' || reply.truncated || !user.content.trim() || !reply.content.trim() ||
      user.content.includes('\0') || reply.content.includes('\0') ||
      /<\s*(?:[|｜]+DSML|tool_calls?\b|function_calls?\b)/iu.test(user.content + '\n' + reply.content)) return false
  if (direct) {
    // A failed operation can still have a finished, visible answer. Never
    // replay a synthetic choice, tool payload or a pending confirmation.
    return !user.canvasChoice && !user.attachmentAction && !user.blockingShotTarget &&
      !reply.canvasActivity?.some(a => a.question || a.status !== 'done' && a.status !== 'error')
  }
  if (reply.canvasActivity?.some(a => a.status !== 'done' || a.question)) return false
  if (chat && (user.canvasChoice || user.attachmentAction || user.blockingShotTarget || user.canvasRequest?.pinnedNodeId ||
      reply.canvasReferences?.length || reply.canvasActivity?.some(a => a.references?.length || a.deliveredFile))) return false
  return true
}

function clip(pair: CanvasDialoguePair, budget: number): CanvasDialoguePair {
  if (pair.user.length + pair.assistant.length <= budget) return pair
  const user = canvasExcerpt(pair.user, Math.max(Math.floor(budget / 3), budget - pair.assistant.length - 4))
  return { user, assistant: canvasExcerpt(pair.assistant, budget - user.length) }
}

/** Only authored text and finished visible answers. No tool arguments, attachment
 * handles, system instructions or stored approvals. The caller has selected one
 * project, conversation, agent and API service. A task boundary ends replay. */
export function canvasDialogue(messages: readonly Message[], canvasId: string, chat: boolean, budget = 32_000, maxPairs = 14) {
  return collectDialogue(messages, canvasId, chat, budget, maxPairs)
}

// Direct API requests are stateless. Switching tools changes permissions, not
// the text conversation. Native recovery retains its stricter task boundary.
function collectDialogue(messages: readonly Message[], canvasId: string, chat: boolean, budget: number, maxPairs: number,
  vendorKey?: string) {
  const recent: CanvasDialoguePair[] = []
  let remaining = budget
  let full = false
  // Search only this task's persisted window. Keep the latest explicit standing
  // instruction when it would otherwise fall out of a long text conversation.
  let remembered: CanvasDialoguePair | undefined
  for (let i = messages.length - 1; i > Math.max(0, messages.length - 201); i--) {
    const reply = messages[i]
    if (reply.role === 'tool') continue
    const user = messages[i - 1]
    if (reply.role !== 'assistant' || user.role !== 'user') break
    i--
    const scope = user.canvasRequest
    if (!scope || scope.canvasId !== canvasId || scope.operationCanvasId) break
    if (vendorKey ? scope.directVendorKey !== vendorKey : !!scope.independent !== chat) break
    if (!usable(user, reply, chat, !!vendorKey)) {
      const interrupted = reply.status === 'error' || reply.status === 'cancelled' || reply.truncated
      if (vendorKey && (interrupted || reply.status === 'done') && !startsNewTopic(user.content) &&
          !user.attachments?.length && !user.nativeSkill) continue
      if (!interrupted || user.attachments?.length || user.nativeSkill || user.attachmentAction || user.canvasChoice ||
          reply.canvasReferences?.length || reply.canvasActivity?.some(a => !isDialogueNotice(a)) || startsNewTopic(user.content)) break
      continue
    }
    const pair = { user: user.content, assistant: reply.content }
    const size = pair.user.length + pair.assistant.length
    if (chat && !remembered && !user.nativeSkill && !user.attachments?.length &&
        /^(?:请|你|帮我|务必|麻烦)*(?:记住|牢记|以后(?:都|请|叫我)|接下来都|始终|我的名字是|我叫|remember\b|always\b|my name is\b)/iu.test(user.content.trim()))
      remembered = pair
    if (!full && size > remaining) {
      // Never discard the entire last draft because it is one character over budget.
      if (!recent.length || remaining >= 1200) {
        const clipped = clip(pair, remaining)
        if (pair === remembered) remembered = clipped
        recent.unshift(clipped)
        remaining = 0
      }
      full = true
    } else if (!full) {
      remaining -= size
      recent.unshift(pair)
      full = recent.length >= maxPairs
    }
    if (startsNewTopic(user.content) || user.attachments?.length || user.nativeSkill || full && (!chat || remembered || recent.length <= 1)) break
  }
  if (full && remembered && !recent.some(pair => pair.user === remembered.user) && recent.length > 1) {
    const oldest = recent[0]
    const available = Math.min(1200, remaining + oldest.user.length + oldest.assistant.length)
    if (available >= 200) recent[0] = clip(remembered, available)
  }
  return recent
}

export function directCanvasHistory(messages: readonly Message[], canvasId: string, chat = false, vendorKey?: string) {
  return collectDialogue(messages, canvasId, chat, 32_000, 14, vendorKey).flatMap(({ user, assistant }) => [
    { role: 'user' as const, content: user }, { role: 'assistant' as const, content: assistant },
  ])
}
