import crypto from 'node:crypto'
import { WORKSPACE_METHOD } from '../shared/canvasWorkspace'
import { grantWorkspace, hasWorkspace } from './workspace/access'
import { canvasVideoRequest, isCanvasVideoAttachment, type CanvasVideoRequest } from '../shared/canvasVideoRequest'
import { CANVAS_DELIVER_FILE_METHOD, CANVAS_PROCESS_VIDEO_METHOD } from '../shared/assistantFiles'
import { asksForCanvasFile } from '../shared/canvasFileRequest'
import { isScriptFileOnly } from '../shared/scriptFileRequest'
import { canvasScopeToken } from './canvasScopeToken'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_METHOD } from '../shared/assetPromptRewriteTool'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { VIDEO_ASSET_CATALOG_METHOD } from '../shared/videoAssetCatalogTool'
import { sanitizeCanvasChatQuestion, writingSkillSnapshotLimit, type CanvasChatActivity, type CanvasChatQuestion } from '../shared/canvasChat'
import { canvasChatOperation, canvasChatReceipt, canvasFailedActivity, canvasWritingOptions } from './canvasChatReceipts'
import { ShotBlockingPlanNotices } from './shotBlockingPlanNotice'
import { requestedShotModelPhase, readUserShotModelChoices, type ShotModelPhase } from '../shared/shotBlockingModelChoice'
import { isUnrequestedDiagramOffer } from './shotDiagramOffer'
import { setShotBlockingModelPreference, UnavailableShotModelError } from '../settings/shotBlockingModelPreferences'
import { listAvailableModels } from './availableModels'
import { shotModelQuestion, shotModelPickerFromOldReply } from './shotModelQuestion'
import { isShotModelSelectionFollowup, readShotModelPicker, type ShotModelPickerSpec } from '../shared/shotModelPicker'
import { selectedAssistantShotModel, ShotModelChoiceRequired } from './assistantShotModel'
import { mintSpendGrant, revokeSpendGrant } from '../spendGrant'
import type { SpendConfirmInfo } from './gateway'
import { canvasAttachmentInScope, isCanvasDocument, sanitizeCanvasAttachments, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { isNativeCanvasAgent } from '../shared/nativeCanvas'
import { isDramaDraftThread } from '../shared/dramaSkill'
import { isBoundWritingSkillId } from '../shared/boundWritingSkillId'
import { assetFeedbackMode, isAssetPromptReturnOnly, isCardFeedback, isPromptDraftFeedback, type AssetFeedbackMode } from '../shared/canvasAssetFeedback'
import { turnPurpose } from '../shared/canvasTurnPurpose'
import { canvasPromptRevision } from '../shared/canvasPromptRevision'
import { assertReviewedCanvasAction, assertReviewedCanvasEffects, canvasActionEffects, canvasIntentConflict, existingCanvasTargets, readCanvasRequestIntent, type CanvasRequestIntent } from '../shared/canvasRequestIntent'
import { CanvasOperationRejected, CanvasResourceRejected } from '../shared/canvasOperationRejected'
import { SCENE_BLOCKING_METHOD } from '../shared/sceneBlockingTool'
import { updateCanvasTargetChoices, tiedCanvasTargetQuestion, type CanvasTargetChoice } from './canvasTargetChoices'
import { CanvasDramaPublication, checkPublicationChoice } from './canvasDramaPublication'
import { CanvasMaterialReads } from './canvasMaterialReads'
import { canvasBreakdownRequest, canvasChoiceAnswer } from './canvasBreakdownRequest'
import { canvasImageRequest, isImageCorrection } from '../shared/canvasImageRequest'
import { CanvasDraftCategory } from './canvasDraftCategory'
import { CanvasDraftTask } from './canvasDraftTask'
import type { CanvasPromptEdit } from '../shared/canvasPromptEdit'
import type { CanvasSnapshot } from './canvasGraph'
import { CanvasPromptEditGuard } from './canvasPromptEditGuard'
import { CanvasCardGeneration } from './canvasCardGeneration'
import { canvasWritingFilter } from '../shared/canvasWritingFilter'
import { routeScriptDrafts, type ScriptRouting } from '../shared/scriptRouting'
import { bindOperationCanvas } from './operationCanvas'
import { CanvasCallGuard } from '../ai/nativeCanvas/canvasCallGuard'
import { generationFollowup } from '../shared/canvasGenerationFollowup'

export type CanvasAssistantScope = { projectId: string; canvasId: string; turnLease?: string; attachmentReader?: 'hermes'; toolDirectory?: true; threadId?: string }
export const CANVAS_ASSISTANT_MCP_PATH = '/mcp/canvas'
type FeedbackScope = { assetFeedback?: AssetFeedbackMode; assetFeedbackCardId?: string; selectedNodeIds?: readonly string[]; scriptRouting?: ScriptRouting; operationCanvasId?: string }
type ConfirmedCanvasIntent = { plan: CanvasRequestIntent; original: boolean }
type RequestReview = {
  independentBlockNotified?: true
  publication: CanvasDramaPublication
  draftCategory: CanvasDraftCategory
  drafts: CanvasDraftTask
  promptEdit?: CanvasPromptEditGuard
  cardGeneration?: CanvasCardGeneration
  intent?: CanvasRequestIntent
  intentRequest?: string
  confirmation?: ConfirmedCanvasIntent
  pendingQuestion?: CanvasChatQuestion
  ambiguousTargets?: ReturnType<typeof updateCanvasTargetChoices>
}
type TurnLease = RequestReview & { id: string; scope: CanvasAssistantScope & FeedbackScope; cardVersionRead?: string; cardLanguage?: 'zh' | 'en'; onActivity?: (activity: CanvasChatActivity) => void; pending: Map<string, CanvasChatActivity>; shotPlans: ShotBlockingPlanNotices; shotModelChoices: ReturnType<typeof readUserShotModelChoices>; choosingModelsFirst: boolean; drawingDiagram: boolean; shotModelPicker?: ShotModelPickerSpec; userRequest: string; shownShotQuestion?: CanvasChatQuestion; spendGrants: Set<string>; awaitingAnswer?: 'choice' | 'writingSkill'; attachments: CanvasAssistantAttachment[]; priorDocuments: ReadonlyMap<string, CanvasAssistantAttachment>; attachmentInstalls: Map<string, Promise<unknown>>; skillId?: string; skillEntryReadThrough?: number; skillEntryRead?: boolean; skillPageVersions?: Map<string, string>; agent?: string; abort: AbortController }
const leases = new Map<string, TurnLease>()
const leasesById = new Map<string, TurnLease>()
const materialReads = new WeakMap<TurnLease, CanvasMaterialReads>()
const hermesGuards = new WeakMap<TurnLease, CanvasCallGuard>()
const pendingBreakdowns = new Map<string, { next: NonNullable<ReturnType<CanvasDramaPublication['followup']>>; expires: number }>()
// A free-text answer can name just the model on the very next turn in this conversation.
const pendingModelQuestions=new Map<string,ShotModelPickerSpec>()
const pendingIntentAnswers = new Map<string, Map<string, ConfirmedCanvasIntent>>()
// Only a request in this turn can authorize file creation. Never infer it from the attachment body.
const fileRequests = new WeakSet<TurnLease>()
const videoRequests = new WeakMap<TurnLease, CanvasVideoRequest>()
const scopeKey = (scope: CanvasAssistantScope): string => JSON.stringify([scope.projectId, scope.canvasId, scope.threadId])

function isCanvasToolAgent(agent?: string) {
  return agent === 'dopi' || isNativeCanvasAgent(agent)
}

function notify(lease: TurnLease, activity: CanvasChatActivity): void {
  // Display bookkeeping must never break the tool transaction or its original result.
  try { lease.onActivity?.(activity) } catch { /* a closed renderer is not a tool failure */ }
}

export function beginCanvasAssistantTurn({message, promptEdit, ...scope}: CanvasAssistantScope & FeedbackScope & { message?: string; promptEdit?: CanvasPromptEdit; scope?: string; attachments?: CanvasAssistantAttachment[]; priorDocuments?: CanvasAssistantAttachment[]; skillId?: string; skills?: { id: string }[]; agent?: string }, onActivity?: (activity: CanvasChatActivity) => void): () => void {
  if (scope.scope && scope.scope !== 'canvas') throw new Error('非画布任务不能取得画布助手授权')
  const key = scopeKey(scope)
  if (leases.has(key)) throw new Error('当前对话仍在处理上一条消息')
  if (scope.operationCanvasId && (scope.assetFeedback || scope.scriptRouting || promptEdit || scope.selectedNodeIds?.length ||
      scope.operationCanvasId === scope.canvasId || isDramaDraftThread(scope.threadId)))
    throw new Error('无法同时操作之前的画布和当前任务。请切换到目标画布后重新发送。')
  const attachments = sanitizeCanvasAttachments(scope.attachments)
  const priorDocuments = new Map((scope.priorDocuments || []).map(file => [file.id, file]))
  if ((attachments.length || priorDocuments.size) && scope.agent !== 'hermes' && !isCanvasToolAgent(scope.agent)) throw new Error('聊天附件仅供已授权的画布助手读取')
  // The provider still gets the original message. Pasted prose is never a
  // command for the host to change defaults or resume a suspended canvas task.
  const independent = scope.assetFeedback === 'independent'
  const isolated = independent || scope.assetFeedback === 'history'
  const reply = isolated ? '' : message?.trim() || ''
  const purpose = turnPurpose(reply)
  const scriptFile = !isCardFeedback(scope.assetFeedback) && isScriptFileOnly(reply)
  if (!scope.operationCanvasId && !scope.scriptRouting && !isDramaDraftThread(scope.threadId) &&
      (purpose.explanation || purpose.cancelled || purpose.textTask && !scope.assetFeedback || scriptFile))
    scope.assetFeedback = 'readOnly'
  const shotModelChoices=readUserShotModelChoices(purpose.readOnly ? '' : reply,listAvailableModels)
  const freshScope = isolated || purpose.readOnly || scriptFile || !!scope.operationCanvasId
  const asked = freshScope ? undefined : pendingModelQuestions.get(key)
  const pending = freshScope ? undefined : pendingBreakdowns.get(key)
  pendingBreakdowns.delete(key)
  const publication = CanvasDramaPublication.begin(purpose.readOnly || scriptFile ? '' : reply, pending && pending.expires > Date.now() ? pending.next : undefined)
  const confirmation = freshScope ? undefined : pendingIntentAnswers.get(key)?.get(reply)
  pendingIntentAnswers.delete(key)
  if (!scope.operationCanvasId && !publication.request && !scope.assetFeedback && !scope.skillId && !scope.skills?.length) scope.assetFeedback = assetFeedbackMode(reply, false)
  const revision = !publication.request && canvasPromptRevision(reply)
  if (!scope.operationCanvasId && !scope.assetFeedback && revision && !revision.source && !revision.write) scope.assetFeedback = 'prompt'
  if (scope.assetFeedback === 'cardWrite' && isAssetPromptReturnOnly(reply)) scope.assetFeedback = 'cardDraft'
  const legacyPicker = shotModelPickerFromOldReply(reply)
  if (asked && !Object.keys(shotModelChoices).length && message?.trim()) {
    const answer=readUserShotModelChoices((asked.phase==='initial'?'首图用':'垫图用')+message.trim(),listAvailableModels)[asked.phase]
    if (answer) shotModelChoices[asked.phase]=answer
  }
  for (const phase of ['initial','edit'] as const) {
    const choice = shotModelChoices[phase]
    if (!choice) continue
    try { setShotBlockingModelPreference(phase, choice) }
    catch (error) {
      // A card or draft can outlive a connection. Keep the requested identity on the turn
      // so placement asks again, even if a different model is saved locally.
      if (!(error instanceof UnavailableShotModelError)) throw error
    }
  }
  let followupPicker = legacyPicker
  if (!followupPicker && asked && !Object.keys(shotModelChoices).length && isShotModelSelectionFollowup(reply)) {
    const stage = [...reply.matchAll(/首图|垫图(?:改图)?|改图/gu)].at(-1)?.[0]
    const phase = stage ? (stage === '首图' ? 'initial' : 'edit') : asked.phase
    followupPicker = phase === asked.phase ? asked : { phase }
  }
  if (!followupPicker) pendingModelQuestions.delete(key)
  const lease: TurnLease = { id: crypto.randomUUID(), scope, onActivity, intent: confirmation?.plan, confirmation, pending: new Map(), shotPlans:new ShotBlockingPlanNotices(),
    publication, draftCategory: new CanvasDraftCategory(), drafts: new CanvasDraftTask(),
    promptEdit: !independent && promptEdit ? new CanvasPromptEditGuard(promptEdit) : undefined,
    shotModelChoices, drawingDiagram:/站位图|走位图|人物位置图/u.test(reply), shotModelPicker:followupPicker, userRequest:reply, choosingModelsFirst:!!followupPicker || requestsModelChoiceFirst(reply), spendGrants: new Set(), attachments, priorDocuments, attachmentInstalls: new Map(),
    skillId: scope.skillId ?? (isCanvasToolAgent(scope.agent) && scope.skills?.length === 1 ? scope.skills[0].id : undefined), agent: scope.agent, abort: new AbortController() }
  if (scope.assetFeedback === 'cardGenerate') {
    lease.cardGeneration = new CanvasCardGeneration({ projectId: scope.projectId, canvasId: scope.canvasId,
      assetId: scope.assetFeedbackCardId, request: reply, attachmentList: attachments })
  }
  if (scope.assetFeedback === 'cardWrite') {
    const zh = /(?:只|仅|改|修改|调整|改写|更新|重写|保存|写回)(?:下|一下|这份|这个)?中文/u.test(reply)
    const en = /(?:只|仅|改|修改|调整|改写|更新|重写|保存|写回)(?:下|一下|这份|这个)?英文/u.test(reply)
    if (zh !== en) lease.cardLanguage = zh ? 'zh' : 'en'
  }
  if (followupPicker && onActivity && !scope.assetFeedback && !scope.skillId && !scope.skills?.length && !isDramaDraftThread(scope.threadId)) {
    const picker = shotModelQuestion(followupPicker, reply, true)
    const { question } = recordQuestion(lease, 'choice', picker)
    lease.shownShotQuestion = question
    const now = Date.now()
    notify(lease, { id: question.id, kind: 'question', toolName: 'oxlyc_ask_user', label: '选择站位图模型', status: 'done',
      startedAt: now, finishedAt: now, question })
  }
  const wantsFile = asksForCanvasFile(message ?? '')
  const fileOnly = wantsFile && isPromptDraftFeedback(scope.assetFeedback)
  if (!promptEdit && !scope.operationCanvasId && !scope.scriptRouting && !publication.request &&
      !isDramaDraftThread(scope.threadId) && !isBoundWritingSkillId(lease.skillId) &&
      (!scope.assetFeedback || independent || scope.assetFeedback === 'readOnly' || fileOnly)) {
    grantWorkspace(lease.abort.signal, JSON.stringify([key, scope.agent, independent]), lease.skillId, message ?? '', onActivity ? scope : undefined)
    if (wantsFile) fileRequests.add(lease)
    const video = !fileOnly && attachments.some(isCanvasVideoAttachment) && canvasVideoRequest(message ?? '')
    if (video) videoRequests.set(lease, video)
  }
  leases.set(key, lease)
  materialReads.set(lease, new CanvasMaterialReads())
  leasesById.set(lease.id, lease)
  return () => {
    if (leases.get(key)?.id !== lease.id) return
    leases.delete(key)
    leasesById.delete(lease.id)
    const next = lease.publication.followup(lease.intentRequest ?? lease.userRequest)
    if (next) {
      for (const [id, entry] of pendingBreakdowns) if (entry.expires <= Date.now()) pendingBreakdowns.delete(id)
      if (pendingBreakdowns.size >= 64) pendingBreakdowns.delete(pendingBreakdowns.keys().next().value!)
      pendingBreakdowns.set(key, { next, expires: Date.now() + 30 * 60_000 })
    }
    lease.abort.abort(new Error('画布助手操作已停止或过期，请重新发送请求'))
    for (const grantId of lease.spendGrants) revokeSpendGrant(grantId)
    lease.spendGrants.clear()
    for (const activity of lease.pending.values()) notify(lease, { ...activity, status: 'cancelled', finishedAt: Date.now(), message: '操作已停止，请以画布当前状态为准' })
    lease.pending.clear()
  }
}

function selectedCanvasSkillLease(params: Record<string, unknown>): TurnLease {
  const lease = requireLease(params)
  if (!lease.skillId || lease.skillId !== params.name) {
    const message = lease.skillId ? '这个 Skill 未被用户选入本条消息。请改用本条消息选中的 Skill。' : '这个 Skill 未被用户选入本条消息，请先在 Skill 菜单选择。'
    throw new CanvasResourceRejected(message, 'skill_not_selected', lease.skillId)
  }
  return lease
}

export function assertSelectedCanvasSkill(params: Record<string, unknown>): void {
  selectedCanvasSkillLease(params)
}


export function recordCanvasSkillPageVersion(params: Record<string, unknown>, resource: string, offset: number, version: string): void {
  const lease = selectedCanvasSkillLease(params)
  const versions = lease.skillPageVersions ??= new Map()
  const previous = versions.get(resource)
  if (offset && previous && version !== previous) throw new Error('Skill 文件已变化，请从 offset=0 重新读取该文件。')
  versions.set(resource, version)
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
  const lease = requireLease(params)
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
  return !!lease && !!scope.turnLease && scope.turnLease === lease.id && isCanvasToolAgent(lease.agent)
}

function canDeliverFile(lease: TurnLease, method: string = CANVAS_DELIVER_FILE_METHOD) {
  if (lease.awaitingAnswer || lease.choosingModelsFirst || lease.abort.signal.aborted) return false
  return method === WORKSPACE_METHOD ? hasWorkspace(lease.abort.signal) : (method === CANVAS_PROCESS_VIDEO_METHOD ? videoRequests : fileRequests).has(lease)
}

export function canvasAssistantAllowsFile(scope: CanvasAssistantScope, method?: string) {
  const lease = leases.get(scopeKey(scope))
  return !!lease && canvasAssistantHasAttachmentTools(scope) && canDeliverFile(lease, method)
}

export function canvasFileTurn(params: Record<string, unknown>, method = CANVAS_DELIVER_FILE_METHOD) {
  const lease = requireLease(params)
  if (!canDeliverFile(lease, method)) throw new CanvasOperationRejected('本轮没有要求交付新文件。', 'action_not_requested')
  return lease.abort.signal
}

export function canvasVideoTurn(params: Record<string, unknown>) {
  const lease = requireLease(params)
  const request = videoRequests.get(lease)
  if (!request || !canDeliverFile(lease, CANVAS_PROCESS_VIDEO_METHOD))
    throw new CanvasOperationRejected('本轮未要求处理所附视频。', 'action_not_requested')
  return request
}

export function canvasAssistantAllowsDramaAnalysis(scope: CanvasAssistantScope): boolean {
  return !isDramaDraftThread(leases.get(scopeKey(scope))?.scope.threadId)
}

export function canvasAssistantAcceptsShotPreview(scope: CanvasAssistantScope): boolean {
  const lease=leases.get(scopeKey(scope))
  if (!lease || lease.abort.signal.aborted || (scope.turnLease && scope.turnLease!==lease.id)) return false
  return scope.turnLease ? lease.agent==='codex' || lease.agent==='workbuddy' : lease.agent==='hermes'
}

export function resolveCanvasAssistantAttachment(params: Record<string, unknown>, purpose: 'current' | 'read' = 'current'): { attachment: CanvasAssistantAttachment; signal: AbortSignal; agent: string } {
  const lease = requireLease(params)
  if (lease.agent !== 'hermes' && !isCanvasToolAgent(lease.agent)) throw new Error('聊天附件仅供已授权的画布助手读取')
  const attachment = lease.attachments.find(item => item.id === params.attachmentId)
    ?? (purpose === 'read' ? lease.priorDocuments.get(String(params.attachmentId)) : undefined)
  if (!attachment) {
    if (purpose !== 'read') throw new Error('该操作需要本轮用户附加的附件。')
    const message = lease.skillId ? '本轮无法使用该附件。请改用本条消息选中的 Skill，或重新附加文件。' : '本轮无法使用该附件，请重新附加文件。'
    throw new CanvasResourceRejected(message, 'attachment_unavailable', lease.skillId)
  }
  if (attachment.source && (attachment.source.projectId !== params.projectId || attachment.source.canvasId !== params.expectedCanvasId)) throw new Error('附件来源不属于当前画布')
  return { attachment, signal: lease.abort.signal, agent: lease.agent }
}

export function listCanvasScriptAttachments(params: Record<string, unknown>, source: 'current' | 'prior') {
  const lease = requireLease(params)
  const documents = source === 'current' ? lease.attachments : [...lease.priorDocuments.values()]
  return documents.filter(file => isCanvasDocument(file) && canvasAttachmentInScope(file, lease.scope.projectId, lease.scope.canvasId))
    .map(file => ({ attachmentId: file.id, title: file.fileName }))
}

/** The user's submitted canvas task authorizes its generation, with an observable notice before any vendor call. */
export function authorizeCanvasAssistantSpend(params: Record<string, unknown>, info: SpendConfirmInfo, verifiedCanvasId?: string): string {
  assertCanvasAssistantAction(params, 'generate')
  if (info.projectId !== params.projectId || !info.nodeId) throw new Error('生成授权不属于当前画布')
  const lease = requireLease(params)
  const media = ({ image: '图片', video: '视频', audio: '音频', text: '文本' } as Record<string, string>)[info.intent] || '内容'
  const display = (value: string, limit: number) => Array.from(String(value || '').slice(0, limit))
    .filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127).join('')
  const now = Date.now()
  if (info.shotBlocking) {
    const shot = info.shotBlocking
    canvasAssistantShotModel(params,shot.mode,info)
    const notice = lease.shotPlans.spending(verifiedCanvasId ?? String(params.expectedCanvasId), {imageId:info.nodeId,videoTitle:shot.videoTitle,
      mode:shot.mode,state:'authorized',sourceTitle:shot.sourceTitle,modelLabel:shot.modelLabel,modelKey:info.modelKey,vendor:info.vendor},shot.scenePlan)
    if (notice) notify(lease,notice)
  } else notify(lease, { id: crypto.randomUUID(), kind: 'notice', toolName: 'oxlyc_generate', label: '生成费用提醒', status: 'done',
    startedAt: now, finishedAt: now,
    message: `即将为 1 个画布节点提交${media}生成，使用 ${display(info.vendor, 64)} / ${display(info.modelKey, 128)}，可能消耗额度或产生费用。按本次任务授权继续执行。`,
    references: [{ kind: 'node', id: info.nodeId, projectId: info.projectId, canvasId: verifiedCanvasId ?? String(params.expectedCanvasId) }] })
  // A notice handler may synchronously stop/switch the task. It must not mint a late authorization.
  assertCanvasAssistantTurn(params)
  assertCanvasAssistantAction(params, 'generate')
  const grantId = mintSpendGrant({ nodeIds: [info.nodeId], maxAttemptsPerNode: 1 })
  lease.spendGrants.add(grantId)
  return grantId
}

/** Observe only an authenticated, leased call; late replies cannot enter the next chat turn. */
export async function observeCanvasAssistantCall<T>(scope: CanvasAssistantScope, method: string, params: Record<string, unknown>, invoke: () => Promise<T>): Promise<T> {
  if (params.projectId !== scope.projectId || params.expectedCanvasId !== scope.canvasId) throw new Error('画布工具事件不属于当前画布')
  const lease = requireLease(params)
  const key = scopeKey(scope)
  if (leases.get(key) !== lease || (scope.turnLease && scope.turnLease !== lease.id)) throw new Error('画布工具事件不属于当前对话')
  const readTarget = method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'read_card' && !!lease.scope.assetFeedbackCardId && params.assetId === lease.scope.assetFeedbackCardId
  const execute = async () => {
    materialReads.get(lease)?.check(method, params)
    if (readTarget) {
      lease.cardVersionRead = undefined
      lease.cardGeneration?.observeCard()
    }
    const publication = lease.publication
    const drafts = lease.drafts
    const result = await invoke()
    if (method === 'canvas.scene' && lease.scope.operationCanvasId &&
        (result as { canvasId?: string } | undefined)?.canvasId !== lease.scope.operationCanvasId)
      throw new CanvasOperationRejected('找不到之前的画布。请在项目中选择需要操作的画布后再试。', 'target_out_of_scope')
    if (method === DRAMA_ANALYSIS_METHOD && params.action === 'status') publication.recordStatus(params.taskId, result)
    if (method === DRAMA_ANALYSIS_METHOD) publication.recordDraft(lease.intent, lease.intentRequest ?? lease.userRequest, params.action, result)
    if (method === DRAMA_ANALYSIS_METHOD && params.action === 'publish') publication.delivered()
    // Reading the same source between completed scenes is progress, not a stalled loop.
    if (leases.get(key) === lease && !lease.awaitingAnswer && drafts === lease.drafts && drafts.record(method, params, result))
      materialReads.get(lease)?.progress()
    if (method === 'canvas.read' && leases.get(key) === lease) {
      lease.ambiguousTargets = updateCanvasTargetChoices(lease.ambiguousTargets, params, result)
    }
    if (readTarget && leases.get(key) === lease) lease.cardGeneration?.observeCard(result)
    if (readTarget && leases.get(key) === lease && result && typeof result === 'object'
      && 'status' in result && result.status === 'card_ready' && 'assetId' in result && result.assetId === lease.scope.assetFeedbackCardId
      && 'version' in result && typeof result.version === 'string' && result.version) lease.cardVersionRead = result.version
    return result
  }
  if (!lease.onActivity || method === 'canvas.ask' && lease.pendingQuestion) return execute()
  const activity: CanvasChatActivity = { id: crypto.randomUUID(), ...canvasChatOperation(method, params), status: 'running', startedAt: Date.now() }
  lease.pending.set(activity.id, activity)
  if (method !== 'canvas.ask') notify(lease, activity)
  try {
    const result = await execute()
    if (leases.get(key)?.id === lease.id && lease.pending.delete(activity.id)) {
      if (method === 'canvas.ask' && (result as { status?: string })?.status === 'not_requested') return result
      const receipt = canvasChatReceipt({ projectId: scope.projectId, canvasId: scope.canvasId }, method, params, result)
      notify(lease, { ...activity, ...receipt, finishedAt: Date.now() })
      if (receipt.status === 'done' && leases.get(key) === lease) {
        const plan = lease.shotPlans.staged(method,params,result)
        if (plan) notify(lease,plan)
      }
    }
    return result
  } catch (error) {
    if (leases.get(key)?.id === lease.id && lease.pending.delete(activity.id)) {
      notify(lease, canvasFailedActivity(activity, method, error, !!lease.awaitingAnswer && error instanceof ShotModelChoiceRequired))
    }
    throw error
  }
}

function requireLease(params: Record<string, unknown>): TurnLease {
  const lease = typeof params.canvasAssistantLease === 'string' ? leasesById.get(params.canvasAssistantLease) : undefined
  if (!lease || lease.scope.projectId !== params.projectId || lease.scope.canvasId !== params.expectedCanvasId) {
    throw new Error('画布助手操作已停止或过期，请重新发送请求')
  }
  return lease
}

export function assertCanvasAssistantTurn(params: Record<string, unknown>): void {
  requireLease(params)
}

export function canvasTurnSelection(params: Record<string, unknown>): readonly string[] {
  return requireLease(params).scope.selectedNodeIds ?? []
}

export function hermesDirectoryOptions(scope: CanvasAssistantScope) {
  const lease = leases.get(scopeKey(scope))
  if (scope.attachmentReader !== 'hermes' || lease?.agent !== 'hermes' || isDramaDraftThread(scope.threadId) ||
      scope.turnLease && scope.turnLease !== lease.id || isBoundWritingSkillId(lease.skillId)) return
  let guard = hermesGuards.get(lease)
  if (!guard) {
    guard = new CanvasCallGuard(activity => { if (leases.get(scopeKey(scope)) === lease) notify(lease, activity) })
    hermesGuards.set(lease, guard)
  }
  const feedback = lease.scope.assetFeedback
  if (feedback === 'independent' || feedback === 'history') return { guard, feedback }
  const filter = feedback === 'readOnly' || isPromptDraftFeedback(feedback) && fileRequests.has(lease)
  return { guard, selectedNodeIds: lease.scope.selectedNodeIds, ...(filter && { feedback }) }
}

export function canvasCardGeneration(params: Record<string, unknown>) {
  return requireLease(params).cardGeneration
}

export function canvasWritingSelection(params: Record<string, unknown>) {
  return canvasWritingFilter(requireLease(params).userRequest)
}

export function canvasDraftCategory(params: Record<string, unknown>) {
  return requireLease(params).draftCategory
}

/** Capture the exact authorization before any asynchronous project or document reads. */
export function captureCanvasBreakdown(params: Record<string, unknown>) {
  const lease = requireLease(params)
  const publication = lease.publication
  const assertActive = () => {
    if (lease.publication !== publication || requireLease(params) !== lease)
      throw new Error('画布操作已停止或过期，请按最新消息继续。')
    assertCanvasAssistantAction(params, DRAMA_ANALYSIS_METHOD)
  }
  return { publication, assertActive, command: lease.userRequest, direct: lease.agent === 'dopi', hasAttachments: lease.attachments.length > 0 }
}

/** Tell the assistant which scope the user's choice restored before it calls another tool. */
export function canvasConfirmedReview(scope: CanvasAssistantScope) {
  const plan = leases.get(scopeKey(scope))?.confirmation?.plan
  if (!plan) return
  return { target: plan.target, effects: plan.effects, nodeIds: plan.nodeIds }
}

/** Capture the lease before asynchronous steering so a delayed acknowledgment cannot amend its successor. */
export function acceptCanvasIntentSteer(scope: CanvasAssistantScope): (message: string) => void {
  const lease = leases.get(scopeKey(scope))
  return message => {
    if (!lease || leases.get(scopeKey(scope)) !== lease || lease.awaitingAnswer || lease.scope.assetFeedback === 'independent') return
    // A correction can arrive after review but before dispatch.
    for (const grant of lease.spendGrants) revokeSpendGrant(grant)
    lease.spendGrants.clear()
    lease.intent = undefined
    lease.intentRequest = message
    lease.draftCategory = new CanvasDraftCategory()
    lease.drafts = new CanvasDraftTask()
    lease.publication = new CanvasDramaPublication(canvasBreakdownRequest(message))
    materialReads.set(lease, new CanvasMaterialReads())
    lease.ambiguousTargets = undefined
    lease.confirmation = undefined
  }
}

// Publishing an existing image and publishing a breakdown are different
// destinations. A bare “加入全剧资产库” can still refer to a reviewed breakdown.
function assertCanvasImageDestination(command: string, possibleBreakdown: boolean) {
  const image = canvasImageRequest(command)
  if (!image || (possibleBreakdown && image === 'candidate' && !/图|张|幅|候选/u.test(command))) return
  throw new CanvasOperationRejected('请将成图交给全剧资产库的候选图或定稿操作。不得改动画布、建立分组或重复生成。', 'action_not_requested')
}

export function resolveCanvasRequest(params: Record<string, unknown>) {
  const lease = requireLease(params)
  assertIndependentScope(lease, 'canvas.resolveRequest', params)
  if (lease.awaitingAnswer) throw new CanvasOperationRejected('请等待用户回答当前问题。', 'awaiting_user')
  const request = lease.intentRequest ?? lease.userRequest
  const confirmed = lease.confirmation?.plan
  // The exact answer to an app-owned choice already identified the user's request.
  const plan = readCanvasRequestIntent(params, request, !!confirmed)
  assertCanvasImageDestination(canvasChoiceAnswer(request), plan.effects.every(effect => effect === 'edit'))
  lease.intent = lease.drafts.review(plan, lease, request)
  const { target, effects, nodeIds } = lease.intent
  return { status: 'ready', target, effects, ...(nodeIds && { nodeIds }) }
}

/** The scene plan service resolves and checks real A/B and shot destinations at the point of saving. */
export function scenePlanReview(params: Record<string, unknown>): CanvasRequestIntent | undefined {
  const lease = requireLease(params)
  if (lease.awaitingAnswer) throw new CanvasOperationRejected('请等待用户回答当前问题。', 'awaiting_user')
  assertReviewedCanvasEffects(lease.intent, SCENE_BLOCKING_METHOD, params)
  return lease.intent
}

/** All providers enter the same scoped MCP route before any canvas write or vendor submission. */
export function requireCanvasRequestIntent(params: Record<string, unknown>, method: string): void {
  const lease = requireLease(params)
  const preview = params.dryRun === true && (method === 'canvas.edit' || method === 'canvas.deleteNodes')
  const review = method === DRAMA_ANALYSIS_METHOD
    ? lease.publication.reviewDraft(lease.intent, lease.intentRequest ?? lease.userRequest, params) : lease.intent
  try {
    if (method === SCENE_BLOCKING_METHOD && (params.request as { action?: unknown })?.action === 'save') scenePlanReview(params)
    else assertReviewedCanvasAction(review, method, params)
  }
  catch (error) {
    if (lease.awaitingAnswer) throw new CanvasOperationRejected('请结束本轮并等待用户回答。', 'awaiting_user')
    const needed = canvasActionEffects(method, params)
    const current = lease.intent
    if (!current || needed.includes('navigate') || lease.confirmation?.original ||
        (lease.confirmation && needed.every(effect => current.effects.includes(effect))) ||
        method === DRAMA_ANALYSIS_METHOD || (method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'submit')) throw error
    // A subtask must not replace the top-level drafting request. Still perform
    // the ambiguity check below even if the draft receipt resolves the scope.
    if (lease.confirmation || !lease.drafts.continues(current, method, params)) {
      if (preview || !current.nodeIds && !needed.some(effect => ['delete', 'edit', 'generate', 'install'].includes(effect))) throw error
      showCanvasIntentQuestion(lease, canvasIntentConflict(current, needed))
    }
  }
  if (lease.intent && lease.ambiguousTargets?.length && canvasActionEffects(method, params).some(effect => effect !== 'navigate')) {
    const question = tiedCanvasTargetQuestion(lease.ambiguousTargets, String(params.targetCanvasId ?? params.expectedCanvasId),
      lease.intent.target, lease.intentRequest ?? lease.userRequest, existingCanvasTargets(method, params))
    if (question && preview) throw new CanvasOperationRejected('目标有重名，请先确认目标节点。预览未执行。', 'ambiguous_target')
    if (question) showCanvasIntentQuestion(lease, question)
  }
}

function showCanvasIntentQuestion(lease: TurnLease, choice: CanvasTargetChoice, previous = lease.intent): never {
  const { question } = recordQuestion(lease, 'choice', choice)
  if (previous) {
    const answers = new Map<string, ConfirmedCanvasIntent>()
    for (const option of question.options) {
      const ids = choice.targetsByOption?.get(option.id)
      const plan = ids ? { ...previous, nodeIds: ids } : option.id === 'original' ? previous : undefined
      if (!plan) continue
      const confirmation = { plan, original: option.id === 'original' }
      answers.set(option.value, confirmation)
      answers.set(`关于“${question.prompt}”：${option.value}`, confirmation)
    }
    if (answers.size) {
      if (pendingIntentAnswers.size >= 256) pendingIntentAnswers.delete(pendingIntentAnswers.keys().next().value!)
      pendingIntentAnswers.set(scopeKey(lease.scope), answers)
    }
  }
  const now = Date.now()
  notify(lease, { id: question.id, kind: 'question', toolName: 'oxlyc_ask_user', label: '确认操作或范围',
    status: 'done', startedAt: now, finishedAt: now, question })
  const options = question.options.map(option => option.label).join(' / ')
  throw new CanvasOperationRejected(`需要用户确认。\n${question.prompt}\n可选项为「${options}」。请结束本轮，等待用户回答。`, 'awaiting_user')
}

/** Personalize the project's choice response only for the originating live canvas turn. */
export function presentCanvasWritingChoice(params: Record<string, unknown>, method: string, result: unknown) {
  if ((method !== DRAMA_ANALYSIS_METHOD && method !== ASSET_PROMPT_REWRITE_METHOD)
    || !result || typeof result !== 'object' || !('status' in result) || result.status !== 'writing_skill_required'
    || !('choices' in result) || !Array.isArray(result.choices)) return result
  const lease = requireLease(params)
  const breakdown = method === DRAMA_ANALYSIS_METHOD
  if (lease.awaitingAnswer) {
    const instruction = '请等待用户回答本轮的选择问题。'
    return { ...result, alreadyAsked: true, instruction, guide: instruction }
  }
  // Only the host's writer catalog can exceed the ordinary six-button limit.
  const optionCount = result.choices.length + Number(breakdown)
  if (!lease.onActivity || !result.choices.length || optionCount > writingSkillSnapshotLimit) {
    lease.awaitingAnswer = 'writingSkill'
    return { ...result, instruction: '请在聊天中列出本次全部可选写词规则并询问用户，结束本轮等待回复。' + (breakdown ? '也可让用户选择只拆清单，稍后写词。' : '') }
  }
  const savedId = 'hasWritingSelection' in result && result.hasWritingSelection === true && 'projectDefault' in result ? result.projectDefault : undefined
  const options = canvasWritingOptions(result.choices, breakdown, savedId)
  const unavailable = 'projectDefault' in result && result.projectDefault === null
  const prompt = (unavailable ? '原写词规则已不可用。' : '') + (breakdown ? '全剧资产用哪套规则写词？也可以只拆清单。' : '本次全剧资产使用哪套写词规则？')
  const document = 'sourceDocument' in result ? result.sourceDocument : undefined
  const sourceTitle = document && typeof document === 'object' && 'title' in document ? document.title : undefined
  const { question, instruction } = recordQuestion(lease, 'writingSkill', { prompt, options, sourceTitle })
  const guide = '画布已显示写词规则按钮，结束本轮等待选择。无需重复列出清单、解释调用过程或展示内部参数。' +
    (breakdown ? '收到选择后保留原剧本和范围，按所选 promptSkill 和 mode=full 继续，只拆清单用 mode=analysis。' :
      '收到选择后沿用原资产范围和所选 promptSkill 继续。') +
    ('sourceDocument' in result ? '继续使用这份剧本在新一轮文档清单中对应的 attachmentId。' : '')
  return { ...result, question, instruction, guide }
}

export function canvasAssistantShotModel(params:Record<string,unknown>,phase:ShotModelPhase,requested:{vendor?:string;modelKey?:string}={}) {
  const lease=requireLease(params)
  try { return selectedAssistantShotModel(phase,requested,lease.shotModelChoices) }
  catch (error) {
    if (!(error instanceof ShotModelChoiceRequired) || lease.awaitingAnswer) throw error
    const spec=lease.shotModelPicker?.phase===phase ? lease.shotModelPicker : {phase}
    const catalog=shotModelQuestion(spec, lease.userRequest)
    if (!lease.onActivity) throw error
    const name=phase==='edit'?'垫图改图':'首图'
    const {question}=recordQuestion(lease,'choice',catalog)
    const now=Date.now()
    notify(lease,{id:question.id,kind:'question',toolName:'oxlyc_ask_user',label:'选择站位图模型',status:'done',startedAt:now,finishedAt:now,question})
    throw new ShotModelChoiceRequired('已在聊天中请用户选择'+name+'模型。请结束本轮，收到回答后继续。')
  }
}

// An explicit request to choose before generating also applies before the model has emitted its choice card.
function requestsModelChoiceFirst(message: string): boolean {
  const clause=/^(?:请)?(?:先让我(?:自己)?选(?:择)?(?:一下)?(?:站位图|首图|改图|垫图|首图和改图|首图和垫图)?(?:的)?模型|等我选好(?:模型)?(?:后)?再(?:生成|出图))(?:吧|好吗)?$/u
  return message.split(/[，,。.!！?？;；\r\n]/u).some(part=>clause.test(part.trim()))
}

export function canLocateProjectNodes(params: Record<string, unknown>): boolean {
  const lease = requireLease(params)
  return !lease.promptEdit && !lease.scope.assetFeedback && !lease.awaitingAnswer && !isDramaDraftThread(lease.scope.threadId) && !isBoundWritingSkillId(lease.skillId)
}

export function assertCanvasAssistantWrite(params: Record<string, unknown>, before: CanvasSnapshot, after: CanvasSnapshot) {
  const lease = requireLease(params)
  lease.promptEdit?.assertWrite(before, after, lease.intentRequest, params.dryRun === true)
}

/** Cached provider tool registrations must not reopen a canvas operation.
 * Readers continue to validate the exact attachment handle or package page. */
function assertIndependentScope(lease: TurnLease, method: string, params: Record<string, unknown>) {
  if (lease.scope.assetFeedback === 'history') throw new CanvasOperationRejected('本轮只查看聊天记录，未操作项目。', 'action_not_requested')
  if (lease.scope.assetFeedback !== 'independent') return
  if ((method === WORKSPACE_METHOD || method === CANVAS_DELIVER_FILE_METHOD || method === CANVAS_PROCESS_VIDEO_METHOD) && canDeliverFile(lease, method)) return
  if (method === 'canvas.attachment' || (method === 'canvas.skill' && lease.skillId && lease.skillId === params.name)) return
  const message = '独立任务未操作画布。要修改节点，请指定画布和节点。'
  // This check can reject a stale tool before an observable operation even starts.
  if (!lease.independentBlockNotified) {
    lease.independentBlockNotified = true
    const now = Date.now()
    notify(lease, { id: crypto.randomUUID(), toolName: 'canvas.scope', label: '独立任务', message,
      status: 'error', blockedByDopi: true, startedAt: now, finishedAt: now })
  }
  throw new CanvasOperationRejected(message, 'action_not_requested')
}

export function assertCanvasAssistantAction(params: Record<string, unknown>, method: string): void {
  const lease = requireLease(params)
  assertIndependentScope(lease, method, params)
  // Delivering a chat file grants no permission to create or change a canvas node.
  if (method === WORKSPACE_METHOD || method === CANVAS_DELIVER_FILE_METHOD || method === CANVAS_PROCESS_VIDEO_METHOD) {
    if (method === CANVAS_PROCESS_VIDEO_METHOD) canvasVideoTurn(params)
    else canvasFileTurn(params, method)
    return
  }
  if (lease.scope.assetFeedback === 'independent') return
  if (lease.scope.operationCanvasId) bindOperationCanvas(lease.scope.operationCanvasId, method, params)
  if (lease.scope.scriptRouting) routeScriptDrafts(lease.scope.scriptRouting, method, params)
  if (method === 'canvas.setPrompt' && !lease.confirmation && !lease.awaitingAnswer) lease.drafts.bindPrompt(params)
  if (isDramaDraftThread(lease.scope.threadId) && !['canvas.skill', 'models.list', 'canvas.read', 'canvas.attachment', VIDEO_ASSET_CATALOG_METHOD].includes(method)) {
    throw new Error('当前拆解任务仅提交总表工作稿，资产操作由入库预览执行。')
  }
  const choosing = lease.choosingModelsFirst && !(method==='canvas.scene' && (params.request as {action?:unknown}|undefined)?.action==='list')
  const cardFeedback = isCardFeedback(lease.scope.assetFeedback)
  // A confirmed image destination is never permission to improvise by
  // creating groups, changing the view or generating another image. Existing
  // analysis publications keep their separate task/revision checks.
  const effects = canvasActionEffects(method, params)
  if (effects.length) {
    const command = canvasChoiceAnswer(lease.intentRequest ?? lease.userRequest)
    const policies = [turnPurpose(command)]
    if (lease.intentRequest) policies.push(turnPurpose(canvasChoiceAnswer(lease.userRequest)))
    if (policies.some(policy => policy.noEditExisting) && effects.some(effect => effect !== 'navigate') &&
        !lease.drafts.onlyNew(method, params))
      throw new CanvasOperationRejected('用户要求保留原有节点。请继续新建草稿，或仅修改本次新建的节点。', 'action_not_requested')
    if (policies.some(policy => policy.noMedia && effects.includes('generate') ||
        policy.noDelete && effects.includes('delete') || policy.noCreate && effects.includes('create')))
      throw new CanvasOperationRejected(lease.scope.assetFeedback === 'cardDraft' ? '本轮仅咨询资产提示词，未生成媒体。' : '本轮没有授权这项操作，已按用户要求停止。', 'action_not_requested')
    if (policies.some(policy => policy.readOnly) && !isDramaDraftThread(lease.scope.threadId) &&
        (!lease.scope.scriptRouting || !!lease.intentRequest)) {
      if (method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'update_card')
        throw new Error('本轮未获准保存资产卡，请在聊天中交付提示词。')
      throw new CanvasOperationRejected('本轮只在聊天中答复，未修改项目。', 'action_not_requested')
    }
    const followup = generationFollowup(command)
    if (followup && !(followup === 'recover' && method === 'generation.task' && params.action === 'deliver'))
      throw new CanvasOperationRejected('本次只处理原任务。请用 oxlyc_generation_task 查询状态，不要新建任务或改动其他节点。', 'action_not_requested')
    assertCanvasImageDestination(command, method === DRAMA_ANALYSIS_METHOD)
    if (method === 'generate' && !lease.cardGeneration && !params.blockingForVideoNodeId &&
        (params.intent ?? 'image') === 'image' && isImageCorrection(command))
      throw new CanvasOperationRejected('本轮尚未授权再次出图。请针对用户原话答复，未明确要求生成时不要提交。', 'action_not_requested')
    if (lease.publication.request && method !== DRAMA_ANALYSIS_METHOD)
      throw new CanvasOperationRejected('本轮只拆资产并入库，不改动画布、写词或生成媒体。', 'action_not_requested')
  }
  if (method === 'generate' && !lease.scope.assetFeedback && canvasPromptRevision(lease.userRequest)) {
    throw new CanvasOperationRejected('本轮仅要求修改提示词。请按用户要求改词，生成媒体需由用户明确指定。', 'action_not_requested')
  }
  lease.promptEdit?.assertAction(method, params)
  if (method === 'generate' && lease.cardGeneration && !lease.awaitingAnswer && !choosing) {
    lease.cardGeneration.assertRequest(params, lease.intent, lease.intentRequest)
    requireCanvasRequestIntent(params, method)
    return
  }
  if (method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'update_card') {
    if (lease.scope.assetFeedback !== 'cardWrite' || lease.awaitingAnswer || choosing) throw new Error('本轮未获准保存资产卡，请在聊天中交付提示词。')
    if (!lease.scope.assetFeedbackCardId || params.assetId !== lease.scope.assetFeedbackCardId || !lease.cardVersionRead || params.version !== lease.cardVersionRead)
      throw new Error('请先用 read_card 读取用户所指的 assetId，并用它本轮返回的 version 修改同一张资产卡。')
    if (lease.cardLanguage && params.edits && typeof params.edits === 'object' && Object.keys(params.edits).some(key => key !== 'original' && key !== lease.cardLanguage))
      throw new Error('只可修改用户要求的语言版本。')
    if (params.canvasIntentCheck) requireCanvasRequestIntent(params, method)
    return
  }
  if (cardFeedback && method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'read_card'
    && (!lease.scope.assetFeedbackCardId || params.assetId !== lease.scope.assetFeedbackCardId || params.assetName !== undefined))
    throw new Error('请用已定位的正式资产卡 assetId 核对原词，对象尚未确定时先问用户。')
  const readingAssetPrompts = method === ASSET_PROMPT_REWRITE_METHOD && (params.action === 'read_card'
    || !cardFeedback && (params.action === 'read' || params.action === 'material'))
  if (lease.awaitingAnswer === 'writingSkill' && (readingAssetPrompts || method === 'canvas.ask')) {
    throw new CanvasOperationRejected('请等待用户回答当前的写词规则问题后再继续。', 'awaiting_user')
  }
  if ((lease.awaitingAnswer || lease.scope.assetFeedback || choosing) && !readingAssetPrompts && !['canvas.read', 'models.list', 'canvas.skill', 'canvas.attachment', 'canvas.ask', VIDEO_ASSET_CATALOG_METHOD].includes(method)) {
    if (lease.awaitingAnswer) throw new CanvasOperationRejected('请结束本轮并等待用户回答，不能先行修改或生成。', 'awaiting_user')
    throw new CanvasOperationRejected(choosing ? '用户要求先选模型。请列出当前可用的模型供用户选择，收到回复后再生成。'
      : '本轮仅咨询或修改草稿，未授权写入或生成。请核实已有资料，在聊天中直接答复。', 'action_not_requested')
  }
  const publishing = method === DRAMA_ANALYSIS_METHOD && params.action === 'publish'
  if (method === DRAMA_ANALYSIS_METHOD && params.action === 'submit') lease.publication.assertSubmission(params.taskId)
  if (params.canvasIntentCheck || publishing) requireCanvasRequestIntent(params, method)
  if (publishing) lease.publication.authorize(lease.intentRequest ?? lease.userRequest, params)
}

export function askCanvasUser(params: Record<string, unknown>) {
  const lease = requireLease(params)
  assertIndependentScope(lease, 'canvas.ask', params)
  const pending = lease.shownShotQuestion ?? (lease.onActivity ? lease.pendingQuestion : undefined)
  if (pending) return answerReceipt(pending)
  if (typeof params.question === 'string') {
    if (params.options !== undefined && (!Array.isArray(params.options) || params.options.length < 2 || params.options.length > 6))
      throw new Error('普通问题需要 2–6 个选项；站位模型使用 shotModelPicker 从目录读取。')
    const explicit = readShotModelPicker(params.shotModelPicker)
    if (params.shotModelPicker !== undefined && !explicit) throw new Error('站位模型选择卡需注明 initial 或 edit 阶段，供应商筛选须使用目录中的供应商编号。')
    const values = Array.isArray(params.options) ? params.options.filter(option => typeof option?.value === 'string') : []
    const phase = explicit?.phase ?? requestedShotModelPhase(params.question, values, lease.drawingDiagram)
    const spec = lease.shotModelPicker ?? explicit ?? (phase ? {phase} : undefined)
    if (spec) {
      const catalog = shotModelQuestion(spec, lease.userRequest)
      return recordQuestion(lease,'choice',catalog)
    }
    if (!lease.scope.assetFeedback && !lease.awaitingAnswer && isUnrequestedDiagramOffer(lease.userRequest, params.question, values))
      return { status: 'not_requested', question: undefined, instruction: '未展示可选配图邀请。不要追问或制图。完成原视频任务，核对后简报结果。' }
  }
  return recordQuestion(lease,'choice',{prompt:params.question,options:params.options})
}

function recordQuestion(lease: TurnLease, purpose: 'choice' | 'writingSkill', {prompt, options, shotModelPicker, sourceTitle}: {
  prompt: unknown; options: unknown; shotModelPicker?: ShotModelPickerSpec; sourceTitle?: unknown
}) {
  const question = sanitizeCanvasChatQuestion({ id: crypto.randomUUID(), prompt, options, originCanvasId: lease.scope.canvasId,
    ...(purpose === 'writingSkill' && { writingSkillPicker: true, sourceTitle }),
    ...(shotModelPicker && { shotModelPicker, shotModelCanvasId: lease.scope.canvasId }),
    ...(purpose === 'choice' && lease.scope.assetFeedback && lease.scope.assetFeedback !== 'readOnly' && { directionCanvasId: lease.scope.canvasId }) })
  if (!question && purpose === 'writingSkill') throw new Error('写词规则列表有无效选项，请核对全剧资产库的写词设置后重试。')
  if (!question) throw new Error('问题需要清晰正文和 2–6 个不同选项，每项包含 id、label、value')
  if (purpose === 'choice' && !shotModelPicker && !lease.scope.assetFeedback)
    checkPublicationChoice(lease.intentRequest ?? lease.userRequest, question, !!lease.publication.request)
  const key=scopeKey(lease.scope)
  pendingModelQuestions.delete(key)
  if (shotModelPicker) {
    if (pendingModelQuestions.size>=256) pendingModelQuestions.delete(pendingModelQuestions.keys().next().value!)
    pendingModelQuestions.set(key,shotModelPicker)
  }
  lease.awaitingAnswer = purpose
  lease.pendingQuestion = question
  lease.intent = undefined
  return answerReceipt(question)
}

function answerReceipt(question: CanvasChatQuestion) {
  return { status: 'awaiting_user', question, instruction: '问题和选项已显示。请在这里结束本轮，等待用户回答。收到选择后直接按其要求继续。' }
}

export { canvasScopeToken, verifyCanvasScopeToken } from './canvasScopeToken'

/** Bind a native client's queued HTTP requests to this turn, never a subsequent lease. */
export function canvasTurnScopeToken(scope: CanvasAssistantScope): string {
  const lease = leases.get(scopeKey(scope))
  if (!lease) throw new Error('画布助手当前没有执行中的请求')
  return canvasScopeToken({ projectId: scope.projectId, canvasId: scope.canvasId, threadId: scope.threadId, turnLease: lease.id })
}

export function scopedCanvasParams(scope: CanvasAssistantScope, method: string, params: Record<string, unknown>): Record<string, unknown> {
  if (!(CANVAS_ASSISTANT_METHODS as readonly string[]).includes(method)) throw new Error('画布助手只能使用画布工具')
  if (params.projectId !== undefined && params.projectId !== scope.projectId) throw new Error('不能操作其他项目')
  const lease = leases.get(scopeKey(scope))
  if (!lease) throw new Error('画布助手当前没有执行中的请求')
  if (scope.turnLease && scope.turnLease !== lease.id) throw new Error('画布助手操作已停止或过期，请重新发送请求')
  assertIndependentScope(lease, method, params)
  if (isBoundWritingSkillId(lease.skillId) && (method !== 'canvas.skill' || params.name !== lease.skillId)) {
    throw new Error('本次写词会话只能读取用户选中的 Skill。')
  }
  if (scope.attachmentReader === 'hermes' && lease.agent !== 'hermes') throw new Error('操作不属于当前 Hermes 对话')
  return { ...params, projectId: scope.projectId, expectedCanvasId: scope.canvasId, canvasAssistantLease: lease.id }
}
