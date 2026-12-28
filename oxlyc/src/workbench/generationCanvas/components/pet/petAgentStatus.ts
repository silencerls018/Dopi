import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../../electron/shared/canvasAssistant'
import { NATIVE_CANVAS_AGENTS, type NativeCanvasAgent } from '../../../../../electron/shared/nativeCanvas'
import { getConversationsRevision, isProjectConversationReady, subscribeConversations } from '../../../ai/conversationPersistence'
import { peekCanvasThreads, type ConversationThread } from '../../../ai/conversationThreads'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useProjectTaskHistoryState } from '../../../project/projectTaskHistoryState'
import { getCanvasAssistantConnection, useCanvasAssistantTurn } from '../../agent/canvasAssistantTurn'
import { petThreadStatus, type PetAgentStatus, type TaskInput } from './petAgentTask'

export type { PetAgentStatus }
export type PetAgentId = 'direct' | 'hermes' | NativeCanvasAgent
const agents: readonly PetAgentId[] = ['direct', 'hermes', ...NATIVE_CANVAS_AGENTS]
const priority = { waiting: 5, working: 4, error: 3, queued: 2, done: 1, reply: 1 }
export function petAgentRole(canvasId: string, id: PetAgentId) {
  return id === 'hermes' ? CANVAS_ASSISTANT_ID : canvasNativeAssistantRoleId(canvasId, id === 'direct' ? 'dopi' : id)
}

// Streaming text changes just one thread. Do not rescan all other histories
// (or start a client) on every delta. Cache entries leave with their threads.
type Cache = Pick<ConversationThread, 'messages' | 'canvasUnread' | 'canvasQueue'> & {
  canvasId: string; en: boolean; liveCanvasId?: string; status?: PetAgentStatus
}
const summaries = new WeakMap<ConversationThread, Cache>()
function readSummary(input: TaskInput) {
  const { thread, canvasId, en, liveCanvasId } = input
  const { messages, canvasUnread, canvasQueue } = thread
  const old = summaries.get(thread)
  if (old && old.messages === messages && old.canvasUnread === canvasUnread && old.canvasQueue === canvasQueue &&
      old.canvasId === canvasId && old.en === en && old.liveCanvasId === liveCanvasId) return old.status
  const status = petThreadStatus(input)
  summaries.set(thread, { messages, canvasUnread, canvasQueue, canvasId, en, liveCanvasId, status })
  return status
}

export function petAgentStatuses(projectId: string, canvasId: string, en: boolean, doubaoAccount?: string) {
  const results = new Map<string, PetAgentStatus>()
  for (const id of agents) {
    const roleId = petAgentRole(canvasId, id)
    const area = peekCanvasThreads(projectId, roleId)
    if (!area) continue
    let chosen: PetAgentStatus | undefined
    let newest = -1, running = false
    for (const thread of area.threads.values()) {
      const liveCanvasId = getCanvasAssistantConnection(projectId, roleId, thread.id).turn?.canvasId
      let status: PetAgentStatus | undefined
      if (id === 'doubao' && (!doubaoAccount || thread.doubaoAccountKey !== doubaoAccount)) {
        // Never expose a different account's result. A live connection may
        // still be running while the account picker is not mounted.
        if (doubaoAccount || thread.id !== area.activeId || liveCanvasId !== canvasId) continue
        status = { phase: 'working', label: en ? 'Working' : '工作中', threadId: thread.id, running: true }
      } else {
        status = readSummary({ projectId, canvasId, thread, shared: id === 'hermes', liveCanvasId, en })
      }
      if (!status) continue
      running ||= status.running
      if (!chosen || priority[status.phase] > priority[chosen.phase] ||
          (priority[status.phase] === priority[chosen.phase] && thread.updatedAt > newest)) {
        chosen = status
        newest = thread.updatedAt
      }
    }
    if (chosen) results.set(id, { ...chosen, running })
  }
  return results
}

const sleep = () => () => {}
const unchanged = () => 0
const empty: ReadonlyMap<string, PetAgentStatus> = new Map()
export function usePetAgentStatuses(open: boolean, doubaoAccount?: string) {
  const { i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const projectId = useProjectCanvasStore(s => open ? s.projectId : undefined)
  const canvasId = useProjectCanvasStore(s => open ? s.activeCanvasId : undefined)
  const resetting = useProjectTaskHistoryState(s => open && s.resettingProjectId === projectId)
  useSyncExternalStore(open ? subscribeConversations : sleep, open ? getConversationsRevision : unchanged, unchanged)
  useCanvasAssistantTurn(s => open ? s.connections : undefined)
  return projectId && canvasId && !resetting && isProjectConversationReady(projectId)
    ? petAgentStatuses(projectId, canvasId, en, doubaoAccount) : empty
}
