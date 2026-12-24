import { useMemo, useSyncExternalStore } from 'react'
import {
  CREATION_HISTORY_ID as role, creationHistoryLabel, creationHistoryRecords, type CreationHistoryRecord,
} from '../../../../electron/shared/creationHistory'
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  canUpdateCreationHistory, getConversationsRevision, isProjectConversationReady,
  notifyCreationHistoryChanged, subscribeConversations,
} from '../../ai/conversationPersistence'
import {
  activateThread, ensureArea, getActiveThread, listThreads, removeThread, startNewThread, updateThreadMessages,
} from '../../ai/conversationThreads'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'

export type CreationMessage = Omit<CreationHistoryRecord, 'creationAction'> & {
  action?: CreationHistoryRecord['creationAction']
}

function visibleMessages(rows: WorkbenchAiMessage[]): CreationMessage[] {
  return creationHistoryRecords(rows, false).map(({ creationAction, ...message }) =>
    creationAction ? { ...message, action: creationAction } : message)
}

function ready(projectId: string) {
  return canUpdateCreationHistory(projectId) && (!getDesktopBridge()?.conversations || isProjectConversationReady(projectId))
}

function readSnapshot(projectId: string, available: boolean) {
  const now = Date.now()
  const thread = getActiveThread(projectId, 'creation', now, role)
  return {
    ready: available,
    threadId: thread.id,
    messages: visibleMessages(thread.messages),
    threads: listThreads(projectId, 'creation', now, role).map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
  }
}

/** Bound to the originating project even if the user switches panels before a response arrives. */
export function creationHistoryForProject(projectId: string) {
  let revision = -1
  let snapshot: ReturnType<typeof readSnapshot> | undefined
  return {
    snapshot() {
      const current = getConversationsRevision()
      const available = ready(projectId)
      if (!snapshot || revision !== current || snapshot.ready !== available) {
        revision = current
        snapshot = readSnapshot(projectId, available)
      }
      return snapshot
    },
    start(): string {
      if (!ready(projectId)) return ''
      const id = startNewThread(projectId, 'creation', Date.now(), role).id
      notifyCreationHistoryChanged(projectId, true)
      return id
    },
    switchTo(id: string): boolean {
      if (!ready(projectId) || !activateThread(projectId, 'creation', id, Date.now(), role)) return false
      notifyCreationHistoryChanged(projectId, true)
      return true
    },
    rename(id: string, title: string): boolean {
      const name = creationHistoryLabel(title)
      if (!ready(projectId) || !name) return false
      const thread = ensureArea(projectId, 'creation', Date.now(), role).threads.get(id)
      if (!thread) return false
      thread.title = name
      notifyCreationHistoryChanged(projectId, true)
      return true
    },
    remove(id: string): boolean {
      if (!ready(projectId) || !removeThread(projectId, 'creation', id, Date.now(), role)) return false
      notifyCreationHistoryChanged(projectId, true)
      return true
    },
    update(id: string, change: (messages: CreationMessage[]) => CreationMessage[]): boolean {
      if (!canUpdateCreationHistory(projectId)) return false
      const next = updateThreadMessages(projectId, 'creation', id, role, rows => {
        const messages = change(visibleMessages(rows))
        return creationHistoryRecords(messages.map(({ action, ...message }) => ({ ...message, creationAction: action })), false)
      }, Date.now())
      if (!next) return false
      notifyCreationHistoryChanged(projectId, next.at(-1)?.status !== 'streaming')
      return true
    },
  }
}

export function useCreationHistory(projectId: string) {
  const resetting = useProjectTaskHistoryState(state => state.resettingProjectId === projectId)
  const controller = useMemo(() => creationHistoryForProject(projectId), [projectId])
  const current = useSyncExternalStore(subscribeConversations, controller.snapshot, controller.snapshot)
  return useMemo(() => {
    const { start, switchTo, rename, remove, update } = controller
    return { ...current, ready: !resetting && current.ready, start, switchTo, rename, remove, update }
  }, [controller, current, resetting])
}
