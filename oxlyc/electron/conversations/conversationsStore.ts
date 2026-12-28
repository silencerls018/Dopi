import { isCanvasAssistantRole } from '../shared/canvasAssistant'
import { CREATION_HISTORY_ID, creationHistoryLabel, creationHistoryRecords } from '../shared/creationHistory'
import { canvasRequestTarget, canvasRetrySelection, sanitizeCanvasQueue, sanitizeCanvasUnread, sanitizeCanvasWires, type BlockingShotTarget, type CanvasAssistantWire, type CanvasQueuedMessage } from '../shared/canvasAssistantQueue'
import type { NativeCanvasMessageSkill } from '../shared/nativeCanvas'
import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, sanitizeCanvasChoiceReply, type CanvasChatActivity, type CanvasChatReference, type CanvasChoiceReply } from '../shared/canvasChat'
import { sanitizePersistedCanvasAttachments, type PersistedCanvasAttachment } from '../shared/canvasAttachments'
import { isDoubaoAccountKey, isDoubaoCanvasRole, retainDoubaoAccountThreads } from '../shared/doubaoConversation'
// conversations.json 的纯数据层(净化 + v1→v2 迁移)。无 electron 依赖,可单测。
// IPC 注册在 conversationsIpc.ts(fs/ipcMain 那层)。
export type PersistedMessage = {
  id: string; role: string; content: string; createdAt?: number
  directorHandoff?: { taskId: string; delivery: 'task_note' | 'revision' }
  directorHandoffError?: string
  truncated?: boolean
  nativeSkill?: NativeCanvasMessageSkill
  canvasChoice?: CanvasChoiceReply
  canvasRequest?: import('../shared/canvasAssistantQueue').CanvasRequestTarget
  attachmentAction?: CanvasQueuedMessage['attachmentAction']
  blockingShotTarget?: BlockingShotTarget
  retrySelectedNodeIds?: string[]
  attachments?: PersistedCanvasAttachment[]
  canvasActivity?: CanvasChatActivity[]
  canvasReferences?: CanvasChatReference[]
  status?: 'pending' | 'streaming' | 'done' | 'error' | 'cancelled'
}
export type PersistedThread = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: PersistedMessage[]
  canvasQueue?: CanvasQueuedMessage[]
  canvasWires?: CanvasAssistantWire[]
  canvasUnread?: string[]
  doubaoAccountKey?: string
}
export type PersistedArea = { activeId: string | null; threads: PersistedThread[] }
export type PersistedRoleConversations = { creation: PersistedArea; generation: PersistedArea }
export type PersistedConversations = {
  v: 3
  roles: Record<string, PersistedRoleConversations>
  /** S6-5 事务回执(审计 A6):整笔撤销入口随对话落盘,reload 后仍可撤销。形状由渲染层校验。 */
  committedProposal?: unknown
}

const MAX_MESSAGES = 200
const MAX_THREADS = 30

/** 回执只做最小形状检(proposalId 必须是非空 string),完整校验在渲染层 parse。 */
export function sanitizeCommittedProposal(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const proposalId = (value as Record<string, unknown>).proposalId
  return typeof proposalId === 'string' && proposalId ? value : null
}

export function sanitizeMessages(value: unknown): PersistedMessage[] {
  if (!Array.isArray(value)) return []
  const out: PersistedMessage[] = []
  for (const item of value.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.id !== 'string' || typeof rec.role !== 'string' || typeof rec.content !== 'string') continue
    const receipt = rec.directorHandoff && typeof rec.directorHandoff === 'object'
      ? rec.directorHandoff as Record<string, unknown> : null
    const directorHandoff = receipt && typeof receipt.taskId === 'string' && receipt.taskId.trim()
      && (receipt.delivery === 'task_note' || receipt.delivery === 'revision')
      ? { taskId: receipt.taskId, delivery: receipt.delivery } as NonNullable<PersistedMessage['directorHandoff']> : undefined
    const skill = rec.role === 'user' && rec.nativeSkill && typeof rec.nativeSkill === 'object' ? rec.nativeSkill as Record<string, unknown> : null
    const nativeSkill: NativeCanvasMessageSkill | undefined = skill && typeof skill.id === 'string' && skill.id.length > 0 && skill.id.length <= 200 && !skill.id.includes('\0')
      && typeof skill.name === 'string' && skill.name.trim().length > 0 && skill.name.length <= 200 && !skill.name.includes('\0')
      ? { id: skill.id, name: skill.name, ...(skill.status === 'provided' ? { status: 'provided' } : {}) } : undefined
    const canvasActivity = rec.role === 'assistant' ? sanitizeCanvasChatActivities(rec.canvasActivity) : []
    const canvasChoice = rec.role === 'user' ? sanitizeCanvasChoiceReply(rec.canvasChoice) : undefined
    const attachments = rec.role === 'user' ? sanitizePersistedCanvasAttachments(rec.attachments) : []
    const canvasReferences = rec.role === 'assistant' ? sanitizeCanvasChatReferences(rec.canvasReferences) : []
    const canvasStatus = rec.role === 'assistant' && typeof rec.status === 'string'
      && ['pending', 'streaming', 'done', 'error', 'cancelled'].includes(rec.status) ? rec.status as PersistedMessage['status'] : undefined
    out.push({
      id: rec.id,
      role: rec.role,
      content: rec.content,
      ...(Number.isFinite(rec.createdAt) ? { createdAt: rec.createdAt as number } : {}),
      ...(directorHandoff ? { directorHandoff } : {}),
      ...(typeof rec.directorHandoffError === 'string' ? { directorHandoffError: rec.directorHandoffError.slice(0, 2000) } : {}),
      ...(rec.truncated === true ? { truncated: true } : {}),
      ...(nativeSkill ? { nativeSkill } : {}),
      ...(canvasChoice ? { canvasChoice } : {}),
      ...canvasRequestTarget({ role: rec.role, canvasRequest: rec.canvasRequest }),
      ...canvasRetrySelection({ role: rec.role, status: canvasStatus, retrySelectedNodeIds: rec.retrySelectedNodeIds, blockingShotTarget: rec.blockingShotTarget, attachmentAction: rec.attachmentAction }),
      ...(attachments.length ? { attachments } : {}),
      ...(canvasActivity.length ? { canvasActivity } : {}),
      ...(canvasReferences.length ? { canvasReferences } : {}),
      ...(canvasStatus ? { status: canvasStatus } : {}),
    })
  }
  return out
}

function sanitizeThread(value: unknown, doubao: boolean, creation: boolean): PersistedThread | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const rec = value as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id) return null
  const createdAt = Number.isFinite(rec.createdAt) ? (rec.createdAt as number) : 0
  const updatedAt = Number.isFinite(rec.updatedAt) ? (rec.updatedAt as number) : createdAt
  if (creation) return {
    id: rec.id,
    title: creationHistoryLabel(rec.title),
    createdAt,
    updatedAt,
    messages: creationHistoryRecords(rec.messages).slice(-MAX_MESSAGES),
  }
  const canvasQueue = Array.isArray(rec.canvasQueue) ? sanitizeCanvasQueue(rec.canvasQueue) : undefined
  const canvasWires = sanitizeCanvasWires(rec.canvasWires)
  const messages = sanitizeMessages(rec.messages)
  const canvasUnread = sanitizeCanvasUnread(rec.canvasUnread, messages)
  return {
    id: rec.id,
    title: typeof rec.title === 'string' ? rec.title : '',
    createdAt,
    updatedAt,
    messages,
    ...(canvasUnread.length && { canvasUnread }),
    ...(canvasQueue ? { canvasQueue } : {}),
    ...(canvasWires.length ? { canvasWires } : {}),
    ...(doubao && isDoubaoAccountKey(rec.doubaoAccountKey) ? { doubaoAccountKey: rec.doubaoAccountKey } : {}),
  }
}

/** 线程列表:净化 + 按 updatedAt 倒序裁到 MAX_THREADS(留最新);activeId 须指向留下的线程。 */
export function sanitizeArea(value: unknown, doubao = false, creation = false): PersistedArea {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { activeId: null, threads: [] }
  const rec = value as Record<string, unknown>
  const threads: PersistedThread[] = []
  if (Array.isArray(rec.threads)) {
    for (const item of rec.threads) {
      const thread = sanitizeThread(item, doubao, creation)
      if (thread) threads.push(thread)
    }
  }
  threads.sort((a, b) => b.updatedAt - a.updatedAt)
  // Match renderer retention. Non-Doubao chats share the undefined account bucket.
  const kept = retainDoubaoAccountThreads(threads, MAX_THREADS, thread => thread.id === rec.activeId || !!thread.canvasQueue?.length
    || thread.messages.some(message => message.status === 'pending' || message.status === 'streaming'))
  const activeId = typeof rec.activeId === 'string' && kept.some((t) => t.id === rec.activeId) ? rec.activeId : null
  return { activeId, threads: kept }
}

/** v1 单条消息数组 → 一条 thread(非空才包);供迁移用。时间戳用迁移时刻。 */
function migrateLegacyMessages(value: unknown, now: number): PersistedArea {
  const messages = sanitizeMessages(value)
  if (messages.length === 0) return { activeId: null, threads: [] }
  const id = `thread-${now}-${Math.round(messages.length)}`
  const firstUser = messages.find((m) => m.role === 'user')
  const title = (firstUser?.content || '').slice(0, 24)
  return { activeId: id, threads: [{ id, title, createdAt: now, updatedAt: now, messages }] }
}

/** 任意磁盘原始内容 → v2(v1 迁移 / v2 净化 / 缺失或损坏 → 空)。 */
const EMPTY_AREA = (): PersistedArea => ({ activeId: null, threads: [] })

function sanitizeRoles(value: unknown): Record<string, PersistedRoleConversations> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const roles: Record<string, PersistedRoleConversations> = {}
  let ordinaryRoles = 0
  for (const [roleId, rawRole] of Object.entries(value as Record<string, unknown>)) {
    // Canvas buckets are application identities, one per canvas, not custom crew roles.
    // They must survive serialization even after the legacy 32-role limit is reached.
    if (!isCanvasAssistantRole(roleId) && roleId !== CREATION_HISTORY_ID) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(roleId) || ordinaryRoles >= 32) continue
      ordinaryRoles++
    }
    const record = rawRole && typeof rawRole === 'object' && !Array.isArray(rawRole)
      ? rawRole as Record<string, unknown>
      : {}
    roles[roleId] = roleId === CREATION_HISTORY_ID
      ? { creation: sanitizeArea(record.creation, false, true), generation: EMPTY_AREA() }
      : { creation: sanitizeArea(record.creation), generation: sanitizeArea(record.generation, isDoubaoCanvasRole(roleId)) }
  }
  return roles
}

export function normalizeToV3(raw: unknown, now: number): PersistedConversations {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (rec.v === 3) {
    return {
      v: 3,
      roles: sanitizeRoles(rec.roles),
      committedProposal: sanitizeCommittedProposal(rec.committedProposal),
    }
  }
  if (rec.v === 2) {
    return {
      v: 3,
      roles: { director: { creation: sanitizeArea(rec.creation), generation: sanitizeArea(rec.generation) } },
      committedProposal: sanitizeCommittedProposal(rec.committedProposal),
    }
  }
  // v1(或无 v 标):旧单线程包成一条 thread。
  return {
    v: 3,
    roles: {
      director: {
        creation: migrateLegacyMessages(rec.creationMessages, now),
        generation: migrateLegacyMessages(rec.generationMessages, now),
      },
    },
    committedProposal: sanitizeCommittedProposal(rec.committedProposal),
  }
}

export function emptyRoleConversations(): PersistedRoleConversations {
  return { creation: EMPTY_AREA(), generation: EMPTY_AREA() }
}

/** The canvas assistant never rewrites legacy role chats, including older extra message fields. */
export function preserveLegacyCanvasChats(previous: unknown, next: PersistedConversations): PersistedConversations {
  const raw = previous && typeof previous === 'object' ? previous as Record<string, unknown> : {}
  const old = raw.v === 3 && raw.roles && typeof raw.roles === 'object'
    ? raw.roles as Record<string, PersistedRoleConversations> : normalizeToV3(previous, Date.now()).roles
  const roles = { ...next.roles }
  for (const [id, role] of Object.entries(old)) {
    if (isCanvasAssistantRole(id) || id === CREATION_HISTORY_ID || !role || typeof role !== 'object') continue
    roles[id] = roles[id] ? { ...roles[id], generation: role.generation } : role
  }
  return { ...next, roles }
}
