import { CANVAS_ASSISTANT_ID, isCanvasAssistantRole } from '../../../electron/shared/canvasAssistant'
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
import type { CanvasQueuedMessage } from '../../../electron/shared/canvasAssistantQueue'
import {
  type ConvArea,
  type ConversationThread,
  activateThread,
  getActiveThread,
  getActiveThreadId,
  hydrateArea,
  listThreads,
  removeThread,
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
import { useCanvasAssistantTurn } from '../generationCanvas/agent/canvasAssistantTurn'

// Generation owns a dedicated history bucket; legacy role buckets remain untouched.
const canvasRoles = new Map<string, string>()
export const getCanvasAssistantRole = (): string => canvasRoles.get(activeProjectId() || '') || CANVAS_ASSISTANT_ID
const getAssistantRoleId = (area: ConvArea): string => area === 'generation' ? getCanvasAssistantRole() : getLegacyAssistantRoleId(area)
const projectRoleIds = new Map<string, string[]>()
const roleIdsFor = (projectId: string): string[] => [...new Set([...BUILTIN_ASSISTANT_ROLES.map(role => role.id), CANVAS_ASSISTANT_ID, ...(projectRoleIds.get(projectId) || [])])]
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
  const canvasTurn = useCanvasAssistantTurn.getState().turn
  if (area === 'generation' && canvasTurn?.projectId === projectId && canvasTurn?.roleId === roleId && canvasTurn.threadId === threadId) return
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
  void writeProjectConversationsNow(projectId).catch(() => {})
}

async function writeProjectConversationsNow(projectId: string, preserveLegacyCanvas = true): Promise<void> {
  const api = getDesktopBridge()?.conversations
  if (!api || !projectId || !loadedProjects.has(projectId)) return
  const result = await api.write(projectId, {
      resetAt: resetVersions.get(projectId) ?? 0,
      preserveLegacyCanvas,
      roles: Object.fromEntries(roleIdsFor(projectId).map((roleId) => [roleId, {
        creation: serializeArea(projectId, 'creation', now(), roleId),
        generation: serializeArea(projectId, 'generation', now(), roleId),
      }])),
      // S6-5 事务回执随对话落盘(审计 A6):「整笔撤销」入口不被一次 reload 蒸发。
      committedProposal: projectId === activeProjectId() ? getCommittedProposal() : projectProposals.get(projectId) ?? null,
    })
  if (!result.ok) throw new Error('无法保存项目会话')
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const loadedProjects = new Set<string>()
export function isProjectConversationReady(projectId: string): boolean { return loadedProjects.has(projectId) }
const projectProposals = new Map<string, ReturnType<typeof getCommittedProposal>>()
const resetVersions = new Map<string, number>()

/** 消息变化后的防抖回写;projectId 在冲刷时刻取(防切换期错绑)。 */
export function scheduleConversationsWrite(getProjectId: () => string | null): void {
  const projectId = getProjectId()
  if (!projectId) return
  if (useProjectTaskHistoryState.getState().resettingProjectId === projectId) return
  clearTimeout(timers.get(projectId))
  timers.set(projectId, setTimeout(() => {
    timers.delete(projectId)
    writeNow(projectId)
  }, WRITE_DEBOUNCE_MS)
  )
}

/** 切项目前调用:取消挂起防抖,把两面板当前 store 消息同步进模型,立即写给指定旧项目。 */
export function flushConversationsNow(projectId: string | null): void {
  if (projectId) { clearTimeout(timers.get(projectId)); timers.delete(projectId) }
  if (!projectId) return
  projectProposals.set(projectId, getCommittedProposal())
  syncActiveMessages(projectId, 'creation', adapters.creation.getMessages(), now(), getAssistantRoleId('creation'))
  syncActiveMessages(projectId, 'generation', adapters.generation.getMessages(), now(), getAssistantRoleId('generation'))
  writeNow(projectId)
}

/** hydrate 后把磁盘上的会话列表迁灌进模型,并把各 area 活动线程气泡投影回面板。 */
export async function loadProjectConversations(projectId: string): Promise<void> {
  const api = getDesktopBridge()?.conversations
  if (!api) return
  const epoch = useProjectTaskHistoryState.getState().epochs[projectId] ?? 0
  const runningAtRead = useCanvasAssistantTurn.getState().turn
  try {
    const { ok, conversations, resetAt } = await api.read(projectId)
    if (!ok) return // Failed reads must never be converted into empty, writable histories.
    if (epoch !== (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) return
    if (ok) resetVersions.set(projectId, resetAt || 0)
    // The serialized copy treats a pending reply as interrupted on a fresh app start.
    // While its connection is live, keep the in-memory thread and its latest receipts.
    const liveRoles = new Set([runningAtRead, useCanvasAssistantTurn.getState().turn]
      .filter(turn => turn?.projectId === projectId).map(turn => turn!.roleId))
    projectRoleIds.set(projectId, [...new Set([...Object.keys(conversations?.roles || {}), ...liveRoles])])
    const stamp = now()
    for (const roleId of roleIdsFor(projectId)) {
      if (!loadedProjects.has(projectId)) hydrateArea(projectId, 'creation', ok ? conversations?.roles?.[roleId]?.creation : null, stamp, roleId)
      if (!liveRoles.has(roleId)) hydrateArea(projectId, 'generation', conversations?.roles?.[roleId]?.generation, stamp, roleId)
    }
    loadedProjects.add(projectId)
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
    bump()
  } catch {
    /* 旁路:读失败不影响面板 */
  }
}

/** Drain scheduled writes before the reset's disk snapshot. */
export async function prepareConversationsForTaskReset(projectId: string): Promise<void> {
  // A loaded project's live stores may be newer than the debounced disk snapshot.
  if (!loadedProjects.has(projectId)) await loadProjectConversations(projectId)
  if (activeProjectId() !== projectId) throw new Error('当前项目已切换，请在目标项目重新操作')
  clearTimeout(timers.get(projectId)); timers.delete(projectId)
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
export function startNewConversation(area: ConvArea): void {
  const projectId = activeProjectId()
  if (!projectId) return
  // 先把当前 store 消息同步进活动线程,再归档建新。
  const roleId = getAssistantRoleId(area)
  syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), roleId)
  startNewThread(projectId, area, now(), roleId)
  adapters[area].setMessages([])
  if (area === 'generation') clearCommittedProposal()
  bump()
  scheduleConversationsWrite(activeProjectId)
}

/** 切到某历史线程:把它的气泡投影回面板。generation 切线程清整笔撤销入口(引用旧线程节点)。 */
export function switchConversation(area: ConvArea, threadId: string): void {
  const projectId = activeProjectId()
  if (!projectId) return
  const roleId = getAssistantRoleId(area)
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

/** 删除线程(含活动线程)。删除活动线程后,把新活动线程气泡投影回面板;若面板此刻正显示被删线程,同步清/换投影。 */
export function deleteConversation(area: ConvArea, threadId: string): void {
  const projectId = activeProjectId()
  if (!projectId) return
  const roleId = getAssistantRoleId(area)
  if (removeThread(projectId, area, threadId, now(), roleId)) {
    // 若删的是活动线程,把新活动线程气泡投影回面板(清面板此刻显示的被删内容)。
    const newActive = getActiveThread(projectId, area, now(), roleId)
    if (newActive) {
      adapters[area].setMessages(newActive.messages.slice())
      seedActiveModelMemory(area, newActive.messages, roleId)
      if (area === 'generation') clearCommittedProposal()
    }
    bump()
    scheduleConversationsWrite(activeProjectId)
  }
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
  if (!projectId || area === 'generation' || roleId === getAssistantRoleId(area)) return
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
  if (!projectId || !loadedProjects.has(projectId) || !isCanvasAssistantRole(roleId) || roleId === getCanvasAssistantRole()) return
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

/** 订阅两面板消息变化 → 同步活动线程 + 防抖回写。返回解除函数。 */
export function initConversationPersistence(getProjectId: () => string | null): () => void {
  getProjectIdProvider = getProjectId
  const onChange = (area: ConvArea) => {
    if (isCreationProjectSwitching()) return
    const projectId = getProjectId()
    if (projectId && loadedProjects.has(projectId)) syncActiveMessages(projectId, area, adapters[area].getMessages(), now(), getAssistantRoleId(area))
    scheduleConversationsWrite(getProjectId)
  }
  const unsubscribeWorkbench = useWorkbenchStore.subscribe((state) => state.creationAiMessages, () => onChange('creation'))
  const unsubscribeCanvas = useGenerationCanvasStore.subscribe((state) => state.generationAiMessages, () => onChange('generation'))
  const unsubscribeProposal = subscribeCommittedProposal(() => scheduleConversationsWrite(getProjectId))
  return () => {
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
  return roleIdsFor(projectId).filter(id => !isCanvasAssistantRole(id))
    .flatMap(roleId => listThreads(projectId, 'generation', now(), roleId).filter(thread => thread.messages.length).map(thread => ({ ...thread, roleId })))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
