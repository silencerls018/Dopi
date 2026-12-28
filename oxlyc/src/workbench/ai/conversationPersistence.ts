import { CANVAS_ASSISTANT_ID, isCanvasAssistantRole } from '../../../electron/shared/canvasAssistant'
import { CREATION_HISTORY_ID } from '../../../electron/shared/creationHistory'
import { CANVAS_SETUP_CLIENTS, type CanvasSetupSnapshot } from '../../../electron/shared/canvasClientSetup'
import { isDoubaoAccountKey, isDoubaoCanvasRole } from '../../../electron/shared/doubaoConversation'
// per-project AI 对话落盘接线层(harness S1b-3 起;2026-06-14 升会话历史)。
// 纯线程模型在 conversationThreads.ts;本层负责:① 订阅两面板 store 消息变化 → 同步进
// 活动线程 + 防抖回写;② IPC 读写;③ 项目切换载入;④ 暴露 UI 操作(新建/切换/删除/列表)
// 给面板与历史弹层。切项目前必须先 flushNow(旧 id),否则防抖窗口里的回写会写错项目文件。
import { getDesktopBridge } from '../../desktop/bridge'
import { seedWorkbenchAgentSession } from '../../api/desktopClient'
import { workbenchSessionKey } from './workbenchAgentRunner'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import {
  getCommittedProposal,
  parseCommittedProposalRecord,
  setCommittedProposal,
  clearCommittedProposal,
  subscribeCommittedProposal,
} from '../generationCanvas/agent/proposalUndo'
import type { WorkbenchAiMessage } from './workbenchAiTypes'
import type { CanvasAssistantWire, CanvasQueuedMessage } from '../../../electron/shared/canvasAssistantQueue'
import {
  type ConvArea,
  type ConversationThread,
  activateThread,
  alignDoubaoAccountThread,
  bindDoubaoAccountThread,
  getActiveThread,
  getActiveThreadId,
  hydrateArea,
  listThreads,
  peekCanvasThreads,
  serializeArea,
  startNewThread,
  syncActiveMessages,
  updateThreadMessages,
} from './conversationThreads'
import { assistantSessionKey, BUILTIN_ASSISTANT_ROLES, type AssistantRoleId } from './assistantRoles'
import { getAssistantRoleId as getLegacyAssistantRoleId, setAssistantRoleId } from './assistantRolePreference'
import { isCreationProjectSwitching } from '../creation/creationBackgroundTurn'
import { getCreationTurnStore } from '../creation/creationTurnController'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { getCanvasAssistantConnection, useCanvasAssistantTurn } from '../generationCanvas/agent/canvasAssistantTurn'

// Generation owns a dedicated history bucket; legacy role buckets remain untouched.
const canvasRoles = new Map<string, string>()
export const getCanvasAssistantRole = (): string => canvasRoles.get(activeProjectId() || '') || CANVAS_ASSISTANT_ID
const getAssistantRoleId = (area: ConvArea): string => area === 'generation' ? getCanvasAssistantRole() : getLegacyAssistantRoleId(area)
const projectRoleIds = new Map<string, string[]>()
const roleIdsFor = (projectId: string): string[] => [...new Set([...BUILTIN_ASSISTANT_ROLES.map(role => role.id), CANVAS_ASSISTANT_ID, CREATION_HISTORY_ID, ...(projectRoleIds.get(projectId) || [])])]
const WRITE_DEBOUNCE_MS = 1000

const now = (): number => Date.now()

// 面板 area ↔ store 投影适配器。活动线程的 messages 实时映射到这些字段(消费组件零改)。
const adapters: Record<ConvArea, {
  getMessages: () => WorkbenchAiMessage[]
  setMessages: (messages: WorkbenchAiMessage[]) => void
}> = {
  creation: {
    getMessages: () => useWorkbenchStore.getState().creationAiMessages,
    setMessages: (messages) => useWorkbenchStore.getState().setCreationAiMessages(messages),
  },
  generation: {
    getMessages: () => useGenerationCanvasStore.getState().generationAiMessages,
    setMessages: (messages) => useGenerationCanvasStore.getState().setGenerationAiMessages(messages),
  },
}

let getProjectIdProvider: () => string | null = () => null
function activeProjectId(): string | null {
  return getProjectIdProvider()
}

/** 把某 area 活动线程的气泡种回模型工作缓存(空→清);per-area 键,互不串。 */
function seedActiveModelMemory(area: ConvArea, messages: readonly WorkbenchAiMessage[], roleId = getAssistantRoleId(area)): void {
  // Codex owns its durable native history. Never seed it into Hermes.
  if (isCanvasAssistantRole(roleId) && roleId !== CANVAS_ASSISTANT_ID) return
  const projectId = activeProjectId()
  const threadId = projectId ? getActiveThreadId(projectId, area, now(), roleId) : 'active'
  if (area === 'generation' && projectId && getCanvasAssistantConnection(projectId, roleId, threadId).turn) return
  if (area === 'creation' && getCreationTurnStore(projectId || '', roleId, threadId).getState().sending) return
  void seedWorkbenchAgentSession(
    area === 'generation' ? assistantSessionKey({ projectId: projectId || undefined, area, roleId, threadId }) : workbenchSessionKey(area, roleId, threadId || 'active'),
    messages.map((message) => ({ role: message.role, content: message.content })),
  )
}

// ─── 历史弹层用的轻量响应式:线程结构变化时 bump,弹层 useSyncExternalStore 订阅 ───
let revision = 0
const listeners = new Set<() => void>()
function bump(): void {
  revision += 1
  for (const cb of listeners) cb()
}
export function getConversationsRevision(): number {
  return revision
}
export function subscribeConversations(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

// ───────────────────────────── 回写 ─────────────────────────────

function writeNow(projectId: string): void {
  // Never race a background flush against a reread. A successful read checks
  // the project reset epoch before permitting the in-memory transcript to win.
  const read = pendingReads.get(projectId)
  if (read) {
    read.flush = true
    return
  }
  void writeProjectConversationsNow(projectId).catch(() => {})
}

// A failed reread must block writes even if this project was loaded earlier.
// Write failures leave the latest version in memory and allow further editing.
const failedReads = new Set<string>()
const failedWrites = new Set<string>()
const pendingWrites = new Map<string, symbol>()

export function getConversationStorageIssue(projectId: string): 'read' | 'write' | undefined {
  if (failedReads.has(projectId)) return 'read'
  if (failedWrites.has(projectId)) return 'write'
}

export async function retryConversationStorage(projectId: string): Promise<void> {
  if (projectId !== activeProjectId() || isCreationProjectSwitching() || pendingReads.has(projectId) ||
      useProjectTaskHistoryState.getState().resettingProjectId === projectId) return
  if (failedReads.has(projectId)) return loadProjectConversations(projectId)
  if (!failedWrites.has(projectId)) return
  prepareConversationSnapshot(projectId)
  await writeProjectConversationsNow(projectId).catch(() => {})
}

async function writeProjectConversationsNow(projectId: string, preserveLegacyCanvas = true): Promise<void> {
  const api = getDesktopBridge()?.conversations
  if (!api || !projectId || !loadedProjects.has(projectId) || failedReads.has(projectId)) return
  const revision = localWriteRevisions.get(projectId) ?? 0
  const write = Symbol()
  pendingWrites.set(projectId, write)
  try {
    // Don't add a new role to an untouched legacy project. An empty last chat also deletes the bucket.
    const roles = roleIdsFor(projectId).filter(id => id !== CREATION_HISTORY_ID
      || listThreads(projectId, 'creation', now(), id).some(thread => thread.messages.length || thread.title))
    const result = await api.write(projectId, {
      resetAt: resetVersions.get(projectId) ?? 0,
      preserveLegacyCanvas,
      roles: Object.fromEntries(roles.map((roleId) => [roleId, {
        creation: serializeArea(projectId, 'creation', now(), roleId),
        generation: serializeArea(projectId, 'generation', now(), roleId),
      }])),
      // S6-5 事务回执随对话落盘(审计 A6):「整笔撤销」入口不被一次 reload 蒸发。
      committedProposal: projectId === activeProjectId() ? getCommittedProposal() : projectProposals.get(projectId) ?? null,
    })
    if (!result.ok) throw new Error('无法保存项目会话')
    savedRevisions.set(projectId, Math.max(savedRevisions.get(projectId) ?? 0, revision))
    if (pendingWrites.get(projectId) === write && failedWrites.delete(projectId)) bump()
  } catch (error) {
    if (pendingWrites.get(projectId) === write) {
      failedWrites.add(projectId)
      bump()
    }
    throw error
  } finally {
    if (pendingWrites.get(projectId) === write) pendingWrites.delete(projectId)
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const localWriteRevisions = new Map<string, number>()
const savedRevisions = new Map<string, number>()
const pendingReads = new Map<string, { flush: boolean }>()
const loadedProjects = new Set<string>()
export function isProjectConversationReady(projectId: string): boolean {
  return loadedProjects.has(projectId) && !pendingReads.has(projectId) && !failedReads.has(projectId)
}

/** An already-running reply may finish while its project is reopening. */
export function canUpdateCreationHistory(projectId: string): boolean {
  return !!projectId && useProjectTaskHistoryState.getState().resettingProjectId !== projectId
    && (!getDesktopBridge()?.conversations || loadedProjects.has(projectId))
}

/** The creation agent owns a transcript only. Never project it into a crew or canvas store. */
export function notifyCreationHistoryChanged(projectId: string, flush: boolean): void {
  bump()
  if (!getDesktopBridge()?.conversations) return
  scheduleConversationsWrite(() => projectId)
  if (flush) flushPendingConversationWrite(projectId)
}
const projectProposals = new Map<string, ReturnType<typeof getCommittedProposal>>()
const resetVersions = new Map<string, number>()

/** 消息变化后的防抖回写;projectId 在冲刷时刻取(防切换期错绑)。 */
export function scheduleConversationsWrite(getProjectId: () => string | null): void {
  const projectId = getProjectId()
  if (!projectId) return
  if (useProjectTaskHistoryState.getState().resettingProjectId === projectId) return
  localWriteRevisions.set(projectId, (localWriteRevisions.get(projectId) ?? 0) + 1)
  clearTimeout(timers.get(projectId))
  timers.set(projectId, setTimeout(() => flushPendingConversationWrite(projectId), WRITE_DEBOUNCE_MS))
}

/** Flush the owning thread directly. Its panel may already be displaying another project. */
export function flushPendingConversationWrite(projectId: string): void {
  const timer = timers.get(projectId)
  if (timer === undefined) return
  clearTimeout(timer)
  timers.delete(projectId)
  writeNow(projectId)
}

function prepareConversationSnapshot(projectId: string) {
  // A forced snapshot can land between incoming text and the next display update.
  for (const { turn } of useCanvasAssistantTurn.getState().connections.values()) {
    if (turn.projectId === projectId) turn.flushReply?.()
  }
  clearTimeout(timers.get(projectId))
  timers.delete(projectId)
}

/** 切项目前调用:取消挂起防抖,把两面板当前 store 消息同步进模型,立即写给指定旧项目。 */
export function flushConversationsNow(projectId: string | null): void {
  if (!projectId) return
  prepareConversationSnapshot(projectId)
  projectProposals.set(projectId, getCommittedProposal())
  // During navigation late replies already live in their owner thread. The departing
  // panel can still display an older partial reply while projections are suspended.
  if (!isCreationProjectSwitching() && isProjectConversationReady(projectId) && activeProjectId() === projectId) {
    syncActiveMessages(projectId, 'creation', adapters.creation.getMessages(), now(), getAssistantRoleId('creation'))
    syncActiveMessages(projectId, 'generation', adapters.generation.getMessages(), now(), getAssistantRoleId('generation'))
  }
  writeNow(projectId)
}

/** hydrate 后把磁盘上的会话列表迁灌进模型,并把各 area 活动线程气泡投影回面板。 */
export async function loadProjectConversations(projectId: string): Promise<void> {
  const api = getDesktopBridge()?.conversations
  if (!api) return
  const epoch = useProjectTaskHistoryState.getState().epochs[projectId] ?? 0
  const runningAtRead = useCanvasAssistantTurn.getState().connections
  const revisionAtRead = localWriteRevisions.get(projectId) ?? 0
  const awaitingSave = revisionAtRead > (savedRevisions.get(projectId) ?? 0) || failedWrites.has(projectId)
  const read = { flush: pendingReads.get(projectId)?.flush ?? false }
  let restoreWrites = false
  pendingReads.set(projectId, read)
  bump()
  try {
    const { ok, conversations, resetAt } = await api.read(projectId)
    if (pendingReads.get(projectId) !== read || epoch !== (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) return
    if (!ok) {
      failedReads.add(projectId)
      return
    }
    const sameHistory = loadedProjects.has(projectId) && (resetVersions.get(projectId) ?? 0) === (resetAt || 0)
    resetVersions.set(projectId, resetAt || 0)
    // The serialized copy treats a pending reply as interrupted on a fresh app start.
    // While its connection is live, keep the in-memory thread and its latest receipts.
    const liveRoles = new Set([...runningAtRead.values(), ...useCanvasAssistantTurn.getState().connections.values()]
      .filter(({ turn }) => turn.projectId === projectId).map(({ turn }) => turn.roleId))
    // A background reply can finish before this read starts, or while it is in flight.
    // Its connection is then gone but the file may still contain its previous partial reply.
    const knownRoles = new Set(roleIdsFor(projectId))
    const preserveLocal = sameHistory && (awaitingSave || (localWriteRevisions.get(projectId) ?? 0) !== revisionAtRead)
    projectRoleIds.set(projectId, [...new Set([...Object.keys(conversations?.roles || {}), ...liveRoles,
      canvasRoles.get(projectId) || CANVAS_ASSISTANT_ID,
      ...(preserveLocal ? knownRoles : [])])])
    const stamp = now()
    // Roles removed by a reset can still have in-memory threads even when
    // absent from the new file. Invalidate them before a later role switch.
    for (const roleId of new Set([...roleIdsFor(projectId), ...knownRoles])) {
      if (!sameHistory) hydrateArea(projectId, 'creation', conversations?.roles?.[roleId]?.creation, stamp, roleId)
      const hasLocalQueue = sameHistory && knownRoles.has(roleId) && listThreads(projectId, 'generation', stamp, roleId)
        .some(thread => thread.canvasQueue?.length)
      if (!sameHistory || (!liveRoles.has(roleId) && !hasLocalQueue && !(preserveLocal && knownRoles.has(roleId)))) {
        hydrateArea(projectId, 'generation', conversations?.roles?.[roleId]?.generation, stamp, roleId)
      }
    }
    loadedProjects.add(projectId)
    const recovered = failedReads.delete(projectId)
    if (!sameHistory) {
      pendingWrites.delete(projectId)
      failedWrites.delete(projectId)
      savedRevisions.set(projectId, localWriteRevisions.get(projectId) ?? 0)
    }
    // A background turn may have finished while disk writes were blocked.
    restoreWrites = preserveLocal && (recovered || read.flush)
    if (activeProjectId() !== projectId) return
    const creationRole = getAssistantRoleId('creation')
    const generationRole = getAssistantRoleId('generation')
    const creationMessages = activateThread(projectId, 'creation', getActiveThreadId(projectId, 'creation', stamp, creationRole), stamp, creationRole)?.messages.slice() || []
    const generationMessages = activateThread(projectId, 'generation', getActiveThreadId(projectId, 'generation', stamp, generationRole), stamp, generationRole)?.messages.slice() || []
    adapters.creation.setMessages(creationMessages)
    adapters.generation.setMessages(generationMessages)
    // 打开项目即把活动线程气泡种回模型记忆——开门就能带记忆接着聊(气泡=UI 与模型记忆的统一真相源,
    // 也覆盖掉 'local' 桶里别的项目残留)。各 area 独立键,互不串。
    seedActiveModelMemory('creation', creationMessages)
    seedActiveModelMemory('generation', generationMessages)
    // 回执种回(仅内存槽为空时;损坏数据 parse 失败则宁缺勿错)。
    if (ok && !getCommittedProposal() && conversations?.committedProposal) {
      const record = parseCommittedProposalRecord(conversations.committedProposal)
      if (record) setCommittedProposal(record)
    }
  } catch {
    if (pendingReads.get(projectId) === read && epoch === (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) {
      failedReads.add(projectId)
    }
  } finally {
    if (pendingReads.get(projectId) === read) {
      pendingReads.delete(projectId)
      if (restoreWrites && !failedReads.has(projectId)) writeNow(projectId)
      bump()
    }
  }
}

/** Persist the live panels before taking a project snapshot. */
export async function persistActiveProjectConversations(projectId: string): Promise<void> {
  // A loaded project's live stores may be newer than the debounced disk snapshot.
  if (!loadedProjects.has(projectId)) await loadProjectConversations(projectId)
  if (activeProjectId() !== projectId) throw new Error('当前项目已切换，请在目标项目重新操作')
  if (getDesktopBridge()?.conversations && !isProjectConversationReady(projectId)) throw new Error('项目会话尚未读取成功，请重试')
  prepareConversationSnapshot(projectId)
  for (const area of ['creation', 'generation'] as const) {
    syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), getAssistantRoleId(area))
  }
  await writeProjectConversationsNow(projectId)
}

export async function clearProjectConversationHistory(projectId: string, resetAt: number): Promise<void> {
  clearTimeout(timers.get(projectId)); timers.delete(projectId)
  resetVersions.set(projectId, resetAt)
  projectProposals.delete(projectId)
  if (activeProjectId() === projectId) clearCommittedProposal()
  for (const roleId of roleIdsFor(projectId)) {
    if (roleId === CREATION_HISTORY_ID) {
      hydrateArea(projectId, 'creation', null, now(), roleId)
      continue
    }
    for (const area of ['creation', 'generation'] as const) {
      for (const thread of listThreads(projectId, area, now(), roleId)) getCreationTurnStore(projectId, roleId, thread.id).getState().abandon()
      const messages = hydrateArea(projectId, area, { activeId: null, threads: [] }, now(), roleId)
      if (activeProjectId() === projectId && roleId === getAssistantRoleId(area)) adapters[area].setMessages(messages)
    }
  }
  if (activeProjectId() === projectId) {
    useWorkbenchStore.getState().setCreationAiDraft('')
    useWorkbenchStore.getState().setCreationAiAttachments([])
    useGenerationCanvasStore.setState({ generationAiDraft: '', generationAiQueuedAttachment: null })
  }
  if (activeProjectId() === projectId) {
    seedActiveModelMemory('creation', adapters.creation.getMessages())
    seedActiveModelMemory('generation', adapters.generation.getMessages())
  }
  bump()
  await writeProjectConversationsNow(projectId, false)
}

// ─────────────────────── UI 操作(面板 + 弹层) ───────────────────────

/** 「新对话」:当前线程归档(留列表),建空活动线程,清面板投影。generation 连带清整笔撤销入口。 */
export function startNewConversation(area: ConvArea, accountKey?: string): void {
  const projectId = activeProjectId()
  if (!projectId || !isProjectConversationReady(projectId)) return
  // 先把当前 store 消息同步进活动线程,再归档建新。
  const roleId = getAssistantRoleId(area)
  syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), roleId)
  startNewThread(projectId, area, now(), roleId, accountKey)
  adapters[area].setMessages([])
  if (area === 'generation') clearCommittedProposal()
  bump()
  scheduleConversationsWrite(activeProjectId)
}

export function alignDoubaoCanvasAccount(projectId: string, roleId: string, accountKey: string, _previousAccountKey?: string): string | null {
  if (activeProjectId() !== projectId || !isProjectConversationReady(projectId) || getCanvasAssistantRole() !== roleId
    || useProjectTaskHistoryState.getState().resettingProjectId === projectId
    || !isDoubaoCanvasRole(roleId) || !isDoubaoAccountKey(accountKey)) return null
  const stamp = now()
  const current = getActiveThread(projectId, 'generation', stamp, roleId)
  if (current.doubaoAccountKey === accountKey) return current.id
  syncActiveMessages(projectId, 'generation', adapters.generation.getMessages(), stamp, roleId)
  const target = alignDoubaoAccountThread(projectId, roleId, accountKey, stamp)
  if (!target) return null
  adapters.generation.setMessages(target.messages.slice())
  if (target.id !== current.id) clearCommittedProposal()
  bump()
  scheduleConversationsWrite(() => projectId)
  return target.id
}

/** Record the owner that the caller has verified for this exact native thread. */
export function bindDoubaoCanvasThread(projectId: string, roleId: string, threadId: string, accountKey: string): boolean {
  if (!isDoubaoCanvasRole(roleId) || !isDoubaoAccountKey(accountKey) || !loadedProjects.has(projectId)
    || useProjectTaskHistoryState.getState().resettingProjectId === projectId) return false
  const stamp = now()
  if (!bindDoubaoAccountThread(projectId, roleId, threadId, accountKey, stamp)) {
    return listThreads(projectId, 'generation', stamp, roleId).some(thread => thread.id === threadId && thread.doubaoAccountKey === accountKey)
  }
  bump()
  scheduleConversationsWrite(() => projectId)
  return true
}

/** 切到某历史线程:把它的气泡投影回面板。generation 切线程清整笔撤销入口(引用旧线程节点)。 */
export function switchConversation(area: ConvArea, threadId: string): void {
  const projectId = activeProjectId()
  if (!projectId || !isProjectConversationReady(projectId)) return
  const roleId = getAssistantRoleId(area)
  if (area === 'generation' && isDoubaoCanvasRole(roleId)) {
    const owner = getActiveThread(projectId, area, now(), roleId).doubaoAccountKey
    if (owner && !listThreads(projectId, area, now(), roleId).some(thread => thread.id === threadId && thread.doubaoAccountKey === owner)) return
  }
  syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), roleId)
  const target = activateThread(projectId, area, threadId, now(), roleId)
  if (!target) return
  adapters[area].setMessages(target.messages.slice())
  if (area === 'generation') clearCommittedProposal()
  // 翻回旧对话:把该线程气泡重建成模型工作缓存喂回去,使模型「记起」这段、无缝接着聊。
  seedActiveModelMemory(area, target.messages, roleId)
  bump()
  scheduleConversationsWrite(activeProjectId)
}

/** 列出某面板的会话线程(含活动),倒序。供历史弹层渲染。 */
export function listConversations(area: ConvArea): ConversationThread[] {
  const projectId = activeProjectId()
  if (!projectId) return []
  return listThreads(projectId, area, now(), getAssistantRoleId(area))
}

export function getActiveConversationId(area: ConvArea): string | null {
  const projectId = activeProjectId()
  if (!projectId) return null
  return getActiveThreadId(projectId, area, now(), getAssistantRoleId(area))
}

/** Reading a result changes neither message contents nor the conversation's position in history. */
export function markCanvasReplyRead(projectId: string, roleId: string, threadId: string, messageId: string) {
  if (activeProjectId() !== projectId || !isProjectConversationReady(projectId) || getCanvasAssistantRole() !== roleId) return
  const area = peekCanvasThreads(projectId, roleId)
  const thread = area?.activeId === threadId && area.threads.get(threadId)
  if (!thread || !thread.canvasUnread?.includes(messageId)) return
  thread.canvasUnread = thread.canvasUnread.filter(id => id !== messageId)
  bump()
  scheduleConversationsWrite(() => projectId)
}

/** A draft belongs to one conversation, even when the pet or sidebar is closed. */
export function setCanvasConversationWire(projectId: string, roleId: string, threadId: string, canvasId: string,
  wire?: Omit<CanvasAssistantWire, 'canvasId'>): boolean {
  if (!canvasId || !isCanvasAssistantRole(roleId) || !isProjectConversationReady(projectId) ||
      useProjectTaskHistoryState.getState().resettingProjectId === projectId) return false
  const thread = getActiveThread(projectId, 'generation', now(), roleId)
  if (thread.id !== threadId) return false
  const current = thread.canvasWires?.find(item => item.canvasId === canvasId)
  if (current?.nodeId === wire?.nodeId && current?.wireSide === wire?.wireSide && current?.referenceId === wire?.referenceId) return true
  replaceCanvasReference(projectId, thread, canvasId, wire)
  return true
}

/** A late reply may consume its original reference, never a replacement or a reconnected port. */
export function consumeCanvasReference(projectId: string, roleId: string, threadId: string, expected: CanvasAssistantWire) {
  if (!loadedProjects.has(projectId) || useProjectTaskHistoryState.getState().resettingProjectId === projectId) return false
  const thread = listThreads(projectId, 'generation', now(), roleId).find(item => item.id === threadId)
  if (!thread?.canvasWires?.includes(expected)) return false
  replaceCanvasReference(projectId, thread, expected.canvasId)
  return true
}

function replaceCanvasReference(projectId: string, thread: ConversationThread, canvasId: string, wire?: Omit<CanvasAssistantWire, 'canvasId'>) {
  const next = thread.canvasWires?.filter(item => item.canvasId !== canvasId) ?? []
  if (wire) next.push({ canvasId, nodeId: wire.nodeId, wireSide: wire.wireSide, referenceId: wire.referenceId,
    ...(wire.petMenu && { petMenu: true }) })
  thread.canvasWires = next
  thread.updatedAt = now()
  bump()
  scheduleConversationsWrite(() => projectId)
}

/** Queue writes use the captured owner, including when a late receipt arrives after navigation. */
export function readCanvasMessageQueue(projectId: string, roleId: AssistantRoleId, threadId: string): CanvasQueuedMessage[] {
  return listThreads(projectId, 'generation', now(), roleId).find(thread => thread.id === threadId)?.canvasQueue || []
}
export function updateCanvasMessageQueue(projectId: string, roleId: AssistantRoleId, threadId: string,
  updater: (queue: CanvasQueuedMessage[]) => CanvasQueuedMessage[]): void {
  if (!loadedProjects.has(projectId)) return
  const thread = listThreads(projectId, 'generation', now(), roleId).find(item => item.id === threadId)
  if (!thread) return
  const previous = thread.canvasQueue || [], next = updater(previous)
  if (next === previous) return
  thread.canvasQueue = next
  thread.updatedAt = now()
  bump()
  scheduleConversationsWrite(() => projectId)
}

/**
 * 把流式结果写回“发起请求时”的角色线程。角色已切走时只更新后台线程；仍在该
 * 角色/线程时同步投影到当前面板，避免跨角色串台或丢失迟到结果。
 */
export function updateRoleConversationMessages(
  area: ConvArea,
  roleId: AssistantRoleId,
  threadId: string,
  updater: (messages: WorkbenchAiMessage[]) => WorkbenchAiMessage[],
  ownerProjectId?: string,
): void {
  const projectId = ownerProjectId ?? activeProjectId()
  if (!projectId) return
  const next = updateThreadMessages(projectId, area, threadId, roleId, updater, now())
  if (!next) return
  const visible = !isCreationProjectSwitching() && activeProjectId() === projectId && getAssistantRoleId(area) === roleId && getActiveThreadId(projectId, area, now(), roleId) === threadId
  if (visible) adapters[area].setMessages(next)
  bump()
  scheduleConversationsWrite(() => projectId)
}

export function switchAssistantRole(area: ConvArea, roleId: AssistantRoleId): void {
  const projectId = activeProjectId()
  if (!projectId || !isProjectConversationReady(projectId) || area === 'generation' || roleId === getAssistantRoleId(area)) return
  const previousRole = getAssistantRoleId(area)
  syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), previousRole)
  setAssistantRoleId(area, roleId)
  const threadId = getActiveThreadId(projectId, area, now(), roleId)
  const target = activateThread(projectId, area, threadId, now(), roleId)
  const messages = target?.messages.slice() || []
  adapters[area].setMessages(messages)
  seedActiveModelMemory(area, messages, roleId)
  bump()
  scheduleConversationsWrite(activeProjectId)
}

/** Switch only the canvas projection; existing Hermes and custom-role records remain intact. */
export function switchCanvasAssistantRole(roleId: string): void {
  const projectId = activeProjectId()
  if (!projectId || !isProjectConversationReady(projectId) || !isCanvasAssistantRole(roleId) || roleId === getCanvasAssistantRole()) return
  syncActiveMessages(projectId, 'generation', adapters.generation.getMessages(), now(), getCanvasAssistantRole())
  projectRoleIds.set(projectId, [...new Set([...(projectRoleIds.get(projectId) || []), roleId])])
  canvasRoles.set(projectId, roleId)
  const target = getActiveThread(projectId, 'generation', now(), roleId)
  const messages = target?.messages.slice() || []
  adapters.generation.setMessages(messages)
  seedActiveModelMemory('generation', messages, roleId)
  bump()
  scheduleConversationsWrite(activeProjectId)
}

// ─────────────────────────── 生命周期 ───────────────────────────

export function pauseChatQueue(projectId: string, roleId: string, threadId: string, reason: string) {
  updateCanvasMessageQueue(projectId, roleId, threadId, rows => {
    if (!rows.some(row => row.state === 'queued' || row.state === 'editing')) return rows
    return rows.map(row => row.state === 'queued' || row.state === 'editing' ? { ...row, state: 'held', error: reason } : row)
  })
}

// The assistant panel can be closed or showing another project when settings signs out.
function pauseSignedOutQueues(snapshot: CanvasSetupSnapshot) {
  for (const client of CANVAS_SETUP_CLIENTS) {
    const change = snapshot.clients[client]?.changed
    if (change?.action !== 'logout' || change.revision !== snapshot.revision) continue
    for (const projectId of loadedProjects) {
      for (const roleId of roleIdsFor(projectId)) {
        if (!roleId.startsWith('canvas-native-' + client + ':')) continue
        for (const thread of listThreads(projectId, 'generation', now(), roleId)) {
          if (thread.canvasQueue?.length) pauseChatQueue(projectId, roleId, thread.id, '账号状态已变化，请确认账号后手动发送。')
        }
      }
    }
  }
}

/** 订阅两面板消息变化 → 同步活动线程 + 防抖回写。返回解除函数。 */
export function initConversationPersistence(getProjectId: () => string | null): () => void {
  getProjectIdProvider = getProjectId
  const onChange = (area: ConvArea) => {
    if (isCreationProjectSwitching()) return
    const projectId = getProjectId()
    if (!projectId || !isProjectConversationReady(projectId)) return
    syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), getAssistantRoleId(area))
    scheduleConversationsWrite(getProjectId)
  }
  const unsubscribeWorkbench = useWorkbenchStore.subscribe((state) => state.creationAiMessages, () => onChange('creation'))
  const unsubscribeCanvas = useGenerationCanvasStore.subscribe((state) => state.generationAiMessages, () => onChange('generation'))
  const unsubscribeProposal = subscribeCommittedProposal(() => scheduleConversationsWrite(getProjectId))
  const unsubscribeSetup = getDesktopBridge()?.nativeCanvas?.onClientSetupChanged?.(pauseSignedOutQueues)
  return () => {
    unsubscribeSetup?.()
    unsubscribeWorkbench()
    unsubscribeCanvas()
    unsubscribeProposal()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  }
}

/** Read-only access to legacy canvas chats. Opening these never changes the active role. */
export function listLegacyCanvasConversations(): Array<ConversationThread & { roleId: string }> {
  const projectId = activeProjectId()
  if (!projectId) return []
  return roleIdsFor(projectId).filter(id => id !== CREATION_HISTORY_ID && !isCanvasAssistantRole(id))
    .flatMap(roleId => listThreads(projectId, 'generation', now(), roleId).filter(thread => thread.messages.length).map(thread => ({ ...thread, roleId })))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
