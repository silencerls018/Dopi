import crypto from 'node:crypto'
import { readToken } from './security'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { VIDEO_ASSET_CATALOG_METHOD } from '../shared/videoAssetCatalogTool'
import { sanitizeCanvasChatQuestion, type CanvasChatActivity } from '../shared/canvasChat'
import { canvasChatOperation, canvasChatReceipt } from './canvasChatReceipts'
import { mintSpendGrant, revokeSpendGrant } from '../spendGrant'
import type { SpendConfirmInfo } from './gateway'
import { sanitizeCanvasAttachments, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { isNativeCanvasAgent } from '../shared/nativeCanvas'
import { isDramaDraftThread } from '../shared/dramaSkill'
import { isBoundWritingSkillId } from '../shared/boundWritingSkillId'
import type { AssetFeedbackMode } from '../shared/canvasAssetFeedback'

export type CanvasAssistantScope = { projectId: string; canvasId: string; turnLease?: string; attachmentReader?: 'hermes'; threadId?: string }
export const CANVAS_ASSISTANT_MCP_PATH = '/mcp/canvas'
type TurnLease = { id: string; scope: CanvasAssistantScope & { assetFeedback?: AssetFeedbackMode }; onActivity?: (activity: CanvasChatActivity) => void; pending: Map<string, CanvasChatActivity>; spendGrants: Set<string>; awaitingAnswer?: boolean; attachments: CanvasAssistantAttachment[]; attachmentInstalls: Map<string, Promise<unknown>>; skillId?: string; skillEntryReadThrough?: number; skillEntryRead?: boolean; agent?: string; abort: AbortController }
const leases = new Map<string, TurnLease>()
const scopeKey = (scope: CanvasAssistantScope): string => JSON.stringify([scope.projectId, scope.canvasId])

function notify(lease: TurnLease, activity: CanvasChatActivity): void {
  // Display bookkeeping must never break the tool transaction or its original result.
  try { lease.onActivity?.(activity) } catch { /* a closed renderer is not a tool failure */ }
}

export function beginCanvasAssistantTurn(scope: CanvasAssistantScope & { scope?: string; attachments?: CanvasAssistantAttachment[]; skillId?: string; agent?: string; assetFeedback?: AssetFeedbackMode }, onActivity?: (activity: CanvasChatActivity) => void): () => void {
  if (scope.scope && scope.scope !== 'canvas') throw new Error('非画布任务不能取得画布助手授权')
  const key = scopeKey(scope)
  if (leases.has(key)) throw new Error('这张画布的助手仍在处理上一条消息')
  const attachments = sanitizeCanvasAttachments(scope.attachments)
  if (attachments.length && scope.agent !== 'hermes' && !isNativeCanvasAgent(scope.agent)) throw new Error('聊天附件仅供已授权的画布助手读取')
  const lease: TurnLease = { id: crypto.randomUUID(), scope, onActivity, pending: new Map(), spendGrants: new Set(), attachments, attachmentInstalls: new Map(), skillId: scope.skillId, agent: scope.agent, abort: new AbortController() }
  leases.set(key, lease)
  return () => {
    if (leases.get(key)?.id !== lease.id) return
    leases.delete(key)
    lease.abort.abort(new Error('画布助手操作已停止或过期，请重新发送请求'))
    for (const grantId of lease.spendGrants) revokeSpendGrant(grantId)
    lease.spendGrants.clear()
    for (const activity of lease.pending.values()) notify(lease, { ...activity, status: 'cancelled', finishedAt: Date.now(), message: '操作已停止，请以画布当前状态为准' })
    lease.pending.clear()
  }
}

function selectedCanvasSkillLease(params: Record<string, unknown>): TurnLease {
  assertCanvasAssistantTurn(params)
  const lease = leases.get(scopeKey({ projectId: String(params.projectId), canvasId: String(params.expectedCanvasId) }))
  if (!lease?.skillId || lease.skillId !== params.name) throw new Error('这个 Skill 未被用户选入本条消息，请先在 Skill 菜单选择。')
  return lease
}

export function assertSelectedCanvasSkill(params: Record<string, unknown>): void {
  selectedCanvasSkillLease(params)
}

export function recordCanvasSkillEntryRead(params: Record<string, unknown>, start: number, end: number, length: number): void {
  const lease = selectedCanvasSkillLease(params)
  const readThrough = lease.skillEntryReadThrough ?? 0
  if (start > readThrough) return
  lease.skillEntryReadThrough = Math.max(readThrough, end)
  lease.skillEntryRead = lease.skillEntryReadThrough >= length
}

export function assertCanvasSkillEntryRead(params: Record<string, unknown>): void {
  if (!selectedCanvasSkillLease(params).skillEntryRead) throw new Error('写词助手尚未读完所选 Skill 的 SKILL.md。请重试或选择支持技能工具的模型。')
}

/** Retries of the same attachment within a turn return its original installation receipt. */
export function installCanvasAttachmentOnce<T>(params: Record<string, unknown>, install: () => Promise<T>): Promise<T> {
  assertCanvasAssistantAction(params, 'canvas.installSkill')
  resolveCanvasAssistantAttachment(params)
  const lease = leases.get(scopeKey({ projectId: String(params.projectId), canvasId: String(params.expectedCanvasId) }))!
  const key = String(params.attachmentId)
  const previous = lease.attachmentInstalls.get(key)
  if (previous) return previous as Promise<T>
  const operation = install().catch(error => { lease.attachmentInstalls.delete(key); throw error })
  lease.attachmentInstalls.set(key, operation)
  return operation
}

/** Hermes uses an explicit signed capability; native callers still need their exact turn token. */
export function canvasAssistantHasAttachmentTools(scope: CanvasAssistantScope): boolean {
  const lease = leases.get(scopeKey(scope))
  // Stable discovery lets Hermes cache the tool while idle, but never borrow a native turn's files.
  if (scope.attachmentReader === 'hermes' && !scope.turnLease) return !lease || lease.agent === 'hermes'
  return !!lease && !!scope.turnLease && scope.turnLease === lease.id && isNativeCanvasAgent(lease.agent)
}

export function canvasAssistantAllowsDramaAnalysis(scope: CanvasAssistantScope): boolean {
  return !isDramaDraftThread(leases.get(scopeKey(scope))?.scope.threadId)
}

export function resolveCanvasAssistantAttachment(params: Record<string, unknown>): { attachment: CanvasAssistantAttachment; signal: AbortSignal; agent: string } {
  assertCanvasAssistantTurn(params)
  const lease = leases.get(scopeKey({ projectId: String(params.projectId), canvasId: String(params.expectedCanvasId) }))!
  if (lease.agent !== 'hermes' && !isNativeCanvasAgent(lease.agent)) throw new Error('聊天附件仅供已授权的画布助手读取')
  const attachment = lease.attachments.find(item => item.id === params.attachmentId)
  if (!attachment) throw new Error('只能读取本轮用户附加的附件，请用户重新附加后再读取')
  if (attachment.source && (attachment.source.projectId !== params.projectId || attachment.source.canvasId !== params.expectedCanvasId)) throw new Error('附件来源不属于当前画布')
  return { attachment, signal: lease.abort.signal, agent: lease.agent }
}

/** The user's submitted canvas task authorizes its generation, with an observable notice before any vendor call. */
export function authorizeCanvasAssistantSpend(params: Record<string, unknown>, info: SpendConfirmInfo): string {
  assertCanvasAssistantAction(params, 'generate')
  if (info.projectId !== params.projectId || !info.nodeId) throw new Error('生成授权不属于当前画布')
  const lease = leases.get(scopeKey({ projectId: info.projectId, canvasId: String(params.expectedCanvasId) }))!
  const media = ({ image: '图片', video: '视频', audio: '音频', text: '文本' } as Record<string, string>)[info.intent] || '内容'
  const display = (value: string, limit: number) => Array.from(String(value || '').slice(0, limit))
    .filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127).join('')
  const now = Date.now()
  notify(lease, { id: crypto.randomUUID(), kind: 'notice', toolName: 'oxlyc_generate', label: '生成费用提醒', status: 'done',
    startedAt: now, finishedAt: now,
    message: `即将为 1 个画布节点提交${media}生成，使用 ${display(info.vendor, 64)} / ${display(info.modelKey, 128)}，可能消耗额度或产生费用。按本次任务授权继续执行。`,
    references: [{ kind: 'node', id: info.nodeId, projectId: info.projectId, canvasId: String(params.expectedCanvasId) }] })
  // A notice handler may synchronously stop/switch the task. It must not mint a late authorization.
  assertCanvasAssistantTurn(params)
  const grantId = mintSpendGrant({ nodeIds: [info.nodeId], maxAttemptsPerNode: 1 })
  lease.spendGrants.add(grantId)
  return grantId
}

/** Observe only an authenticated, leased call; late replies cannot enter the next chat turn. */
export async function observeCanvasAssistantCall<T>(scope: CanvasAssistantScope, method: string, params: Record<string, unknown>, invoke: () => Promise<T>): Promise<T> {
  if (params.projectId !== scope.projectId || params.expectedCanvasId !== scope.canvasId) throw new Error('画布工具事件不属于当前画布')
  assertCanvasAssistantTurn(params)
  const key = scopeKey(scope), lease = leases.get(key)!
  if (!lease.onActivity) return invoke()
  const activity: CanvasChatActivity = { id: crypto.randomUUID(), ...canvasChatOperation(method, params), status: 'running', startedAt: Date.now() }
  lease.pending.set(activity.id, activity)
  notify(lease, activity)
  try {
    const result = await invoke()
    if (leases.get(key)?.id === lease.id && lease.pending.delete(activity.id)) {
      notify(lease, { ...activity, ...canvasChatReceipt(scope, method, params, result), finishedAt: Date.now() })
    }
    return result
  } catch (error) {
    if (leases.get(key)?.id === lease.id && lease.pending.delete(activity.id)) {
      const cancelled = error instanceof Error && /用户已取消|已停止|操作已停止或过期/.test(error.message)
      notify(lease, { ...activity, status: cancelled ? 'cancelled' : 'error', finishedAt: Date.now(),
        message: cancelled ? '操作已取消' : '操作未完成，请查看回复或画布中的说明' })
    }
    throw error
  }
}

export function assertCanvasAssistantTurn(params: Record<string, unknown>): void {
  const scope = { projectId: String(params.projectId || ''), canvasId: String(params.expectedCanvasId || '') }
  if (!params.canvasAssistantLease || leases.get(scopeKey(scope))?.id !== params.canvasAssistantLease) throw new Error('画布助手操作已停止或过期，请重新发送请求')
}

export function assertCanvasAssistantAction(params: Record<string, unknown>, method: string): void {
  assertCanvasAssistantTurn(params)
  const lease = leases.get(scopeKey({ projectId: String(params.projectId), canvasId: String(params.expectedCanvasId) }))!
  if (isDramaDraftThread(lease.scope.threadId) && !['canvas.skill', 'models.list', 'canvas.read', 'canvas.attachment', VIDEO_ASSET_CATALOG_METHOD].includes(method)) {
    throw new Error('当前拆解任务仅提交总表工作稿，资产操作由入库预览执行。')
  }
  if ((lease.awaitingAnswer || lease.scope.assetFeedback) && !['canvas.read', 'models.list', 'canvas.skill', 'canvas.attachment', 'canvas.ask', VIDEO_ASSET_CATALOG_METHOD].includes(method)) {
    throw new Error(lease.awaitingAnswer ? '已向用户显示选择问题，请结束本轮并等待用户回答，不能先行修改或生成'
      : '本轮仅咨询资产方向或修改提示词草稿。请读取原设定，使用 oxlyc_ask_user 询问方向或在聊天中交付提示词。')
  }
}

export function askCanvasUser(params: Record<string, unknown>) {
  assertCanvasAssistantTurn(params)
  const lease = leases.get(scopeKey({ projectId: String(params.projectId), canvasId: String(params.expectedCanvasId) }))!
  const question = sanitizeCanvasChatQuestion({ id: crypto.randomUUID(), prompt: params.question, options: params.options,
    ...(lease.scope.assetFeedback && { directionCanvasId: lease.scope.canvasId }) })
  if (!question) throw new Error('问题需要清晰正文和 2–6 个不同选项，每项包含 id、label、value')
  lease.awaitingAnswer = true
  return { status: 'awaiting_user', question, instruction: '选项已显示在聊天中。结束本轮并等待用户点击或文字回答；不要替用户选择，不要重复提问或继续执行。' }
}

export function canvasScopeToken(scope: CanvasAssistantScope): string {
  const secret = readToken()
  if (!secret || !scope.projectId || !scope.canvasId) throw new Error('画布助手连接尚未准备好')
  const payload = Buffer.from(JSON.stringify(scope)).toString('base64url')
  return `${payload}.${crypto.createHmac('sha256', secret).update(`canvas:${payload}`).digest('base64url')}`
}

/** Bind a native client's queued HTTP requests to this turn, never a subsequent lease. */
export function canvasTurnScopeToken(scope: CanvasAssistantScope): string {
  const lease = leases.get(scopeKey(scope))
  if (!lease) throw new Error('画布助手当前没有执行中的请求')
  return canvasScopeToken({ projectId: scope.projectId, canvasId: scope.canvasId, turnLease: lease.id })
}

export function verifyCanvasScopeToken(token: string): CanvasAssistantScope | null {
  try {
    const [payload, signature, extra] = token.split('.')
    if (extra || !payload || !signature) return null
    const scope = JSON.parse(Buffer.from(payload, 'base64url').toString()) as CanvasAssistantScope
    const expected = canvasScopeToken(scope)
    const a = Buffer.from(token), b = Buffer.from(expected)
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? scope : null
  } catch { return null }
}

export function scopedCanvasParams(scope: CanvasAssistantScope, method: string, params: Record<string, unknown>): Record<string, unknown> {
  if (!(CANVAS_ASSISTANT_METHODS as readonly string[]).includes(method)) throw new Error('画布助手只能使用画布工具')
  if (params.projectId !== undefined && params.projectId !== scope.projectId) throw new Error('不能操作其他项目')
  const lease = leases.get(scopeKey(scope))
  if (!lease) throw new Error('画布助手当前没有执行中的请求')
  if (scope.turnLease && scope.turnLease !== lease.id) throw new Error('画布助手操作已停止或过期，请重新发送请求')
  if (isBoundWritingSkillId(lease.skillId) && (method !== 'canvas.skill' || params.name !== lease.skillId)) {
    throw new Error('本次写词会话只能读取用户选中的 Skill。')
  }
  if (['canvas.attachment', 'canvas.installSkill'].includes(method) && scope.attachmentReader === 'hermes' && lease.agent !== 'hermes') throw new Error('附件不属于当前 Hermes 对话')
  return { ...params, projectId: scope.projectId, expectedCanvasId: scope.canvasId, canvasAssistantLease: lease.id }
}
