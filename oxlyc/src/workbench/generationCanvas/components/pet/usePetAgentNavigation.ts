import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { getCanvasAssistantRole, markCanvasReplyRead, switchConversation } from '../../../ai/conversationPersistence'
import { peekCanvasThreads } from '../../../ai/conversationThreads'
import type { CanvasAssistantPreferences } from '../../agent/canvasAssistantPreferences'
import { petAgentRole, type PetAgentId, type PetAgentStatus } from './petAgentStatus'

type Scope = { projectId: string; canvasId: string; roleId: string; threadId: string }
type Panel = Scope & {
  active: boolean
  floating: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  doubaoAccount?: string
  switchingDoubaoAccount: boolean
  currentAccount: () => string | undefined
  updatePreferences: (patch: Partial<CanvasAssistantPreferences>) => void
}

function messageElement(list: HTMLDivElement, id: string) {
  return list.querySelector<HTMLElement>(`article[data-message-id="${CSS.escape(id)}"]`)
}

/** Only acknowledge a reply that was visible in the actual conversation.
 * Opening the chooser, previewing history or a background tab cannot read it. */
function useVisibleReply({ projectId, canvasId, roleId, threadId, active, floating, scrollRef, doubaoAccount }: Panel) {
  const thread = active ? peekCanvasThreads(projectId, roleId)?.threads.get(threadId) : undefined
  const unread = thread?.canvasUnread
  const verified = roleId !== petAgentRole(canvasId, 'doubao') ||
    (!!doubaoAccount && thread?.doubaoAccountKey === doubaoAccount)
  useEffect(() => {
    const list = scrollRef.current
    if (!list || !verified || !unread?.length || !thread) return
    const id = unread.find(id => {
      const index = thread.messages.findIndex(message => message.id === id)
      return thread.messages[index - 1]?.canvasRequest?.canvasId === canvasId
    })
    const article = id && messageElement(list, id)
    if (!article) return
    let timer: number | undefined
    const visible = () => {
      if (document.hidden || !document.hasFocus() || !article.isConnected || list.closest('[inert]')) return false
      const bounds = list.getBoundingClientRect(), rect = article.getBoundingClientRect()
      const top = Math.max(0, bounds.top, rect.top), bottom = Math.min(innerHeight, bounds.bottom, rect.bottom)
      if (!rect.height || bottom - top < Math.min(20, rect.height / 2)) return false
      return article.contains(document.elementFromPoint((rect.left + rect.right) / 2, (top + bottom) / 2))
    }
    const check = () => {
      window.clearTimeout(timer)
      if (visible()) timer = window.setTimeout(() => {
        if (visible()) markCanvasReplyRead(projectId, roleId, threadId, id)
      }, 500)
    }
    const observer = new IntersectionObserver(check, { root: list })
    observer.observe(article)
    const overlay = new MutationObserver(check)
    const panel = list.closest('.canvas-assistant')
    if (panel) overlay.observe(panel, { attributes: true, attributeFilter: ['inert'] })
    list.addEventListener('scroll', check, { passive: true })
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('blur', check)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
      overlay.disconnect()
      list.removeEventListener('scroll', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('blur', check)
    }
  }, [projectId, canvasId, roleId, threadId, thread, unread, verified, scrollRef, floating])
}

export function usePetAgentNavigation(panel: Panel) {
  useVisibleReply(panel)
  const { projectId, canvasId, roleId, threadId, scrollRef, active, floating,
    doubaoAccount, switchingDoubaoAccount, currentAccount, updatePreferences } = panel
  const [target, setTarget] = useState<Scope & { messageId?: string }>()
  useLayoutEffect(() => {
    if (!target) return
    if (!floating || target.projectId !== projectId || target.canvasId !== canvasId || target.roleId !== roleId) {
      setTarget(undefined)
      return
    }
    if (!active || switchingDoubaoAccount || getCanvasAssistantRole() !== roleId) return
    const thread = peekCanvasThreads(projectId, roleId)?.threads.get(target.threadId)
    if (!thread || (roleId === petAgentRole(canvasId, 'doubao') &&
      (!doubaoAccount || currentAccount() !== doubaoAccount || thread.doubaoAccountKey !== doubaoAccount))) {
      setTarget(undefined)
      return
    }
    if (thread.id !== threadId) {
      switchConversation('generation', thread.id)
      return
    }
    const frame = requestAnimationFrame(() => {
      if (target.messageId && scrollRef.current) {
        messageElement(scrollRef.current, target.messageId)?.scrollIntoView({ block: 'nearest' })
      }
      setTarget(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [target, projectId, canvasId, roleId, threadId, active, floating, scrollRef, doubaoAccount, switchingDoubaoAccount, currentAccount])

  return (id: PetAgentId, status?: PetAgentStatus) => {
    setTarget(status && { projectId, canvasId, roleId: petAgentRole(canvasId, id),
      threadId: status.threadId, messageId: status.messageId })
    updatePreferences(id === 'hermes' || id === 'direct' ? { mode: id } : { mode: 'native', agent: id })
  }
}
