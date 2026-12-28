// 会话线程模型(2026-06-14 会话历史,plan docs/archive/plan/2026-06-14-conversation-history.md)。
// 纯模型:per-project × per-area 的「活动线程 + 归档线程」,是对话气泡的唯一真相源。
// messages 仍由面板经 store 写入(流式),接线层(conversationPersistence)把 store 变化
// 同步进活动线程;运行中的占位消息保留在内存，序列化时才过滤，保证首个 token 能按 id 写回。
import type { WorkbenchAiMessage } from './workbenchAiTypes'
import { CREATION_HISTORY_ID, creationHistoryLabel, creationHistoryRecords } from '../../../electron/shared/creationHistory'
import { canvasRequestTarget, canvasRetrySelection, sanitizeCanvasQueue, sanitizeCanvasUnread, sanitizeCanvasWires, type CanvasAssistantWire, type CanvasQueuedMessage } from '../../../electron/shared/canvasAssistantQueue'
import type { PersistedConversationArea, PersistedThread } from '../../desktop/bridge'
import { DEFAULT_ASSISTANT_ROLE_ID, type AssistantRoleId } from './assistantRoles'
import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, sanitizeCanvasChoiceReply } from '../../../electron/shared/canvasChat'
import { sanitizePersistedCanvasAttachments } from '../../../electron/shared/canvasAttachments'
import { isDoubaoAccountKey, isDoubaoCanvasRole, retainDoubaoAccountThreads } from '../../../electron/shared/doubaoConversation'

export type ConvArea = 'creation' | 'generation'

export type ConversationThread = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: WorkbenchAiMessage[]
  canvasQueue?: CanvasQueuedMessage[]
  canvasWires?: CanvasAssistantWire[]
  canvasUnread?: string[]
  doubaoAccountKey?: string
}

type AreaModel = {
  activeId: string
  threads: Map<string, ConversationThread>
}
type ProjectModel = Record<ConvArea, AreaModel>

const MAX_THREADS = 30

// per-project 模型。Map 按 projectId 寻址,切项目无需 swap(各项目一条记录)。
const projects = new Map<string, ProjectModel>()
const freshThreads = new WeakSet<ConversationThread>()

function newId(): string {
  // crypto.randomUUID 在 renderer 可用;不依赖 Date.now 以便测试可注入。
  return `thread-${crypto.randomUUID()}`
}

function freshThread(now: number, doubaoAccountKey?: string): ConversationThread {
  const thread: ConversationThread = { id: newId(), title: '', createdAt: now, updatedAt: now, messages: [],
    ...(doubaoAccountKey ? { doubaoAccountKey } : {}) }
  freshThreads.add(thread)
  return thread
}

function emptyArea(now: number): AreaModel {
  const thread = freshThread(now)
  return { activeId: thread.id, threads: new Map([[thread.id, thread]]) }
}

function projectRoleKey(projectId: string, roleId: AssistantRoleId): string {
  return `${projectId}\u0000${roleId}`
}

function ensureProject(projectId: string, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): ProjectModel {
  const key = projectRoleKey(projectId, roleId)
  let model = projects.get(key)
  if (!model) {
    model = { creation: emptyArea(now), generation: emptyArea(now) }
    projects.set(key, model)
  }
  return model
}

export function ensureArea(projectId: string, area: ConvArea, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): AreaModel {
  return ensureProject(projectId, now, roleId)[area]
}

/** Listing status must not initialize histories for clients the user has never opened. */
export function peekCanvasThreads(projectId: string, roleId: string) {
  return projects.get(projectRoleKey(projectId, roleId))?.generation
}

/** 首条「实质」user 文本派生标题(跳过寒暄/极短),截断到 24 字;无则空串。 */
const GREETING = /^(在吗|你好|hi|hello|嗨|哈喽|帮我看|帮我看下|帮我看一下|看一下|看看)[\s，,。.!！?？~]*$/i
export function deriveThreadTitle(messages: readonly WorkbenchAiMessage[]): string {
  for (const message of messages) {
    if (message.role !== 'user') continue
    const text = (message.content || '').trim()
    if (text.length < 2 || GREETING.test(text)) continue
    return text.slice(0, 24)
  }
  // 全是寒暄/无实质:退而取第一条 user 任意文本
  const firstUser = messages.find((m) => m.role === 'user')
  return (firstUser?.content || '').trim().slice(0, 24)
}

/** 该线程的展示标题:显式 title 优先,否则实时从 messages 派生(空线程→'新对话')。 */
export function threadDisplayTitle(thread: ConversationThread): string {
  if (thread.title.trim()) return thread.title.trim()
  const derived = deriveThreadTitle(thread.messages)
  return derived || '新对话'
}

export function getActive(area: AreaModel): ConversationThread {
  return area.threads.get(area.activeId) as ConversationThread
}

/** 裁到 MAX_THREADS:保留活动线程 + 其余按 updatedAt 倒序留最新。 */
function pruneThreads(area: AreaModel): void {
  if (area.threads.size <= MAX_THREADS) return
  const sorted = [...area.threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  const mustKeep = (thread: ConversationThread) => thread.id === area.activeId || !!thread.canvasQueue?.length
    || thread.messages.some(message => message.status === 'pending' || message.status === 'streaming')
  // Other clients have no account key, so all their threads share one quota.
  const kept = retainDoubaoAccountThreads(sorted, MAX_THREADS, mustKeep)
  area.threads = new Map(kept.map(thread => [thread.id, thread]))
}

// ───────────────────────────── 操作 ─────────────────────────────

/**
 * 持久化不变量:`pending`/`streaming` 空白气泡可在内存线程中存活，以便角色切换后
 * 首个 token 仍能按消息 id 写回；但绝不落盘。序列化时丢掉「瞬时态且无内容」的
 * 助手气泡；有部分内容的流式气泡保留（中断也留半成品）。
 */
function dropTransientBlank(messages: readonly WorkbenchAiMessage[]): WorkbenchAiMessage[] {
  return messages.filter((m) => {
    const transient = m.status === 'pending' || m.status === 'streaming'
    return !(m.role === 'assistant' && transient && !m.content.trim() && !m.canvasActivity?.length && !m.canvasReferences?.length)
  })
}

/** 面板流式写入后:把 store 的活动消息同步进活动线程(+bump updatedAt,+空标题时派生)。 */
export function syncActiveMessages(
  projectId: string,
  area: ConvArea,
  messages: readonly WorkbenchAiMessage[],
  now: number,
  roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID,
): void {
  const thread = getActive(ensureArea(projectId, area, now, roleId))
  const settled = messages.slice()
  thread.messages = settled
  if (settled.length > 0) thread.updatedAt = now
  if (!thread.title.trim()) thread.title = deriveThreadTitle(settled)
}

/** 在指定角色/线程上更新消息；用于角色切走后仍把在途输出写回它的原线程。 */
export function updateThreadMessages(
  projectId: string,
  area: ConvArea,
  threadId: string,
  roleId: AssistantRoleId,
  updater: (messages: WorkbenchAiMessage[]) => WorkbenchAiMessage[],
  now: number,
): WorkbenchAiMessage[] | null {
  const thread = ensureArea(projectId, area, now, roleId).threads.get(threadId)
  if (!thread) return null
  const next = updater(thread.messages.slice())
  if (area === 'generation') {
    const before = thread.messages.at(-1), reply = next.at(-1), request = next.at(-2)
    // Ignore streaming deltas and edits to an already delivered response.
    // A late steering acknowledgement can append its own already-final reply.
    if (reply?.role === 'assistant' && request?.role === 'user' && request.canvasRequest &&
        (before?.id !== reply.id || before.status !== reply.status)) {
      const settled = reply.status === 'done' || reply.status === 'error'
      const arriving = settled && (next.length > thread.messages.length ||
        (before?.id === reply.id && (before.status === 'pending' || before.status === 'streaming')))
      const unread = thread.canvasUnread ?? []
      if (arriving || unread.length) thread.canvasUnread = sanitizeCanvasUnread(arriving ? [...unread, reply.id] : unread, next)
    }
  }
  thread.messages = next
  thread.updatedAt = now
  if (!thread.title.trim()) thread.title = deriveThreadTitle(next)
  return next.slice()
}

/** 「新对话」:活动线程留在列表(归档),建一条空线程设为活动。返回新活动线程(空 messages)。 */
export function startNewThread(projectId: string, area: ConvArea, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID,
  accountKey?: string): ConversationThread {
  const model = ensureArea(projectId, area, now, roleId)
  const current = getActive(model)
  const doubao = area === 'generation' && isDoubaoCanvasRole(roleId)
  const requestedOwner = isDoubaoAccountKey(accountKey) ? accountKey : undefined
  const owner = doubao ? requestedOwner ?? current.doubaoAccountKey : undefined
  // 当前活动为空(没聊过)→ 复用它,不堆叠空线程。
  if (!current.messages.length && !current.canvasQueue?.length && !current.canvasWires?.length && (!doubao || current.doubaoAccountKey === owner)) return current
  if (owner && isUnboundPlaceholder(current)) {
    current.doubaoAccountKey = owner
    return current
  }
  return addThread(model, now, owner)
}

function isUnboundPlaceholder(thread: ConversationThread): boolean {
  return freshThreads.has(thread) && !thread.doubaoAccountKey && !thread.title && !thread.messages.length && !thread.canvasQueue?.length && !thread.canvasWires?.length
}

function addThread(model: AreaModel, now: number, accountKey?: string): ConversationThread {
  const next = freshThread(now, accountKey)
  model.threads.set(next.id, next)
  model.activeId = next.id
  pruneThreads(model)
  return next
}

export function alignDoubaoAccountThread(projectId: string, roleId: AssistantRoleId, accountKey: string, now: number): ConversationThread | null {
  if (!isDoubaoCanvasRole(roleId) || !isDoubaoAccountKey(accountKey)) return null
  const model = ensureArea(projectId, 'generation', now, roleId)
  const current = getActive(model)
  if (current.doubaoAccountKey === accountKey) return null
  const target = [...model.threads.values()].reverse().filter(thread => thread.doubaoAccountKey === accountKey)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt)[0]
  if (target) {
    model.activeId = target.id
    return target
  }
  if (isUnboundPlaceholder(current)) {
    current.doubaoAccountKey = accountKey
    return current
  }
  return addThread(model, now, accountKey)
}

/** The caller supplies the identity confirmed by the native runtime for this specific thread. */
export function bindDoubaoAccountThread(projectId: string, roleId: AssistantRoleId, threadId: string, accountKey: string, now: number): boolean {
  if (!isDoubaoCanvasRole(roleId) || !isDoubaoAccountKey(accountKey)) return false
  const thread = ensureArea(projectId, 'generation', now, roleId).threads.get(threadId)
  if (!thread || thread.doubaoAccountKey) return false
  thread.doubaoAccountKey = accountKey
  return true
}

/** 切到某线程:设为活动,返回其 messages 供接线层投影进 store。未知 id → 返回 null。 */
export function activateThread(projectId: string, area: ConvArea, threadId: string, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): ConversationThread | null {
  const model = ensureArea(projectId, area, now, roleId)
  const target = model.threads.get(threadId)
  if (!target) return null
  model.activeId = threadId
  return target
}

/** 删除线程(含活动线程)。删除活动线程后,把活动指向剩余线程中最新一个;无剩余则新建空线程。返回是否删除。 */
export function removeThread(projectId: string, area: ConvArea, threadId: string, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): boolean {
  const model = ensureArea(projectId, area, now, roleId)
  const deleted = model.threads.get(threadId)
  if (!deleted) return false
  const wasActive = threadId === model.activeId
  model.threads.delete(threadId)
  if (wasActive) {
    // 删除活动线程后,活动落到剩余线程中最新一个;没有则新建一条空线程当活动。
    const doubao = area === 'generation' && isDoubaoCanvasRole(roleId)
    const remaining = [...model.threads.values()].filter(thread => !doubao || thread.doubaoAccountKey === deleted.doubaoAccountKey)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (remaining) {
      model.activeId = remaining.id
    } else {
      const blank = freshThread(now, doubao ? deleted.doubaoAccountKey : undefined)
      model.threads.set(blank.id, blank)
      model.activeId = blank.id
    }
  }
  return true
}

export function getActiveThread(projectId: string, area: ConvArea, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): ConversationThread {
  return getActive(ensureArea(projectId, area, now, roleId))
}

export function getActiveThreadId(projectId: string, area: ConvArea, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): string {
  return ensureArea(projectId, area, now, roleId).activeId
}

/** 列出线程(含活动),按 updatedAt 倒序——供历史弹层渲染。 */
export function listThreads(projectId: string, area: ConvArea, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): ConversationThread[] {
  return [...ensureArea(projectId, area, now, roleId).threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

// ──────────────────────── 序列化 / 迁灌 ────────────────────────

export function serializeArea(projectId: string, area: ConvArea, now: number, roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID): PersistedConversationArea {
  const model = ensureArea(projectId, area, now, roleId)
  if (roleId === CREATION_HISTORY_ID) {
    if (area === 'generation') return { activeId: null, threads: [] }
    const threads = [...model.threads.values()].map(({ id, title, createdAt, updatedAt, messages }) => ({
      id, title: creationHistoryLabel(title), createdAt, updatedAt, messages: creationHistoryRecords(messages),
    }))
    return { activeId: model.activeId, threads }
  }
  const threads: PersistedThread[] = [...model.threads.values()].map((thread) => ({
    id: thread.id,
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    ...(thread.doubaoAccountKey ? { doubaoAccountKey: thread.doubaoAccountKey } : {}),
    ...(thread.canvasQueue?.length ? { canvasQueue: sanitizeCanvasQueue(thread.canvasQueue) } : {}),
    ...(thread.canvasWires?.length ? { canvasWires: sanitizeCanvasWires(thread.canvasWires) } : {}),
    ...(area === 'generation' && thread.canvasUnread?.length ? { canvasUnread: thread.canvasUnread.slice() } : {}),
    messages: dropTransientBlank(thread.messages).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      ...(m.directorHandoff ? { directorHandoff: m.directorHandoff } : {}),
      ...(m.directorHandoffError ? { directorHandoffError: m.directorHandoffError } : {}),
      ...(m.truncated ? { truncated: true } : {}),
      ...(m.role === 'user' && m.nativeSkill ? { nativeSkill: m.nativeSkill } : {}),
      ...(m.role === 'user' && m.canvasChoice ? { canvasChoice: sanitizeCanvasChoiceReply(m.canvasChoice) } : {}),
      ...canvasRetrySelection(m),
      ...canvasRequestTarget(m),
      ...(m.role === 'user' && m.attachments?.length ? { attachments: sanitizePersistedCanvasAttachments(m.attachments) } : {}),
      ...(m.role === 'assistant' && m.canvasActivity?.length ? { canvasActivity: sanitizeCanvasChatActivities(m.canvasActivity) } : {}),
      ...(m.role === 'assistant' && m.canvasReferences?.length ? { canvasReferences: sanitizeCanvasChatReferences(m.canvasReferences) } : {}),
      // Plain text exchanges also need an explicit completion receipt to resume after restart.
      ...(m.role === 'assistant' && m.status ? { status: m.status } : {}),
      ...(Number.isFinite(m.createdAt) ? { createdAt: m.createdAt } : {}),
    })),
  }))
  return { activeId: model.activeId, threads }
}

/** 从磁盘 area 迁灌进模型;返回活动线程 messages(接线层投影进 store)。空/无活动 → 建空线程。 */
export function hydrateArea(
  projectId: string,
  area: ConvArea,
  persisted: PersistedConversationArea | null | undefined,
  now: number,
  roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID,
): WorkbenchAiMessage[] {
  const model = ensureProject(projectId, now, roleId)
  const doubao = area === 'generation' && isDoubaoCanvasRole(roleId)
  const threads = new Map<string, ConversationThread>()
  for (const t of persisted?.threads ?? []) {
    if (!t || typeof t.id !== 'string' || !t.id) continue
    threads.set(t.id, {
      id: t.id,
      title: typeof t.title === 'string' ? t.title : '',
      createdAt: Number.isFinite(t.createdAt) ? t.createdAt : now,
      updatedAt: Number.isFinite(t.updatedAt) ? t.updatedAt : now,
      ...(doubao && isDoubaoAccountKey(t.doubaoAccountKey) ? { doubaoAccountKey: t.doubaoAccountKey } : {}),
      ...(t.canvasQueue?.length ? { canvasQueue: sanitizeCanvasQueue(t.canvasQueue, true, t.messages) } : {}),
      ...(area === 'generation' && t.canvasWires?.length ? { canvasWires: sanitizeCanvasWires(t.canvasWires) } : {}),
      ...(area === 'generation' && t.canvasUnread?.length ? { canvasUnread: sanitizeCanvasUnread(t.canvasUnread, t.messages ?? []) } : {}),
      messages: roleId === CREATION_HISTORY_ID ? creationHistoryRecords(t.messages) : (t.messages ?? []).map((m) => ({
        id: m.id,
        role: m.role as WorkbenchAiMessage['role'],
        content: m.content,
        ...(m.directorHandoff ? { directorHandoff: m.directorHandoff } : {}),
        ...(m.directorHandoffError ? { directorHandoffError: m.directorHandoffError } : {}),
        ...(m.truncated ? { truncated: true } : {}),
        ...(m.role === 'user' && m.nativeSkill ? { nativeSkill: m.nativeSkill } : {}),
        ...(m.role === 'user' && m.canvasChoice ? { canvasChoice: sanitizeCanvasChoiceReply(m.canvasChoice) } : {}),
        ...canvasRetrySelection(m),
        ...canvasRequestTarget(m),
        ...(m.role === 'user' && m.attachments?.length ? { attachments: sanitizePersistedCanvasAttachments(m.attachments) } : {}),
        ...(m.role === 'assistant' && m.canvasActivity?.length ? { canvasActivity: sanitizeCanvasChatActivities(m.canvasActivity).map(activity => activity.status === 'running'
          ? { ...activity, status: 'cancelled' as const, message: '上次执行已中断，完成状态请以画布为准' } : activity) } : {}),
        ...(m.role === 'assistant' && m.canvasReferences?.length ? { canvasReferences: sanitizeCanvasChatReferences(m.canvasReferences) } : {}),
        ...(m.role === 'assistant' && m.status
          ? { status: m.status === 'pending' || m.status === 'streaming' ? 'cancelled' as const : m.status } : {}),
        ...(Number.isFinite(m.createdAt) ? { createdAt: m.createdAt } : {}),
      })),
    })
  }
  let activeId = persisted?.activeId && threads.has(persisted.activeId) ? persisted.activeId : null
  if (!activeId) {
    // 无合法活动线程:有线程则取最新,否则建空。
    const newest = [...threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (newest) {
      activeId = newest.id
    } else {
      const blank = freshThread(now)
      threads.set(blank.id, blank)
      activeId = blank.id
    }
  }
  model[area] = { activeId, threads }
  return (threads.get(activeId) as ConversationThread).messages.slice()
}

/** 测试用:清空全部模型。 */
export function __resetConversationThreadsForTests(): void {
  projects.clear()
}

