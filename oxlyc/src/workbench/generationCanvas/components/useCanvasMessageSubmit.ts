import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { activityText } from '../agent/canvasActivityText'
import React from 'react'
import i18n from '../../../i18n'
import { CANVAS_EDITION } from '../../../canvasEdition'
import { useWorkbenchStore } from '../../workbenchStore'
import { isCreationProjectReady } from '../../creation/creationBackgroundTurn'
import { readCanvasScriptScene } from '../agent/canvasScriptScene'
import { prepareScriptDelivery, scriptDeliveryReply, type ScriptDelivery } from '../agent/scriptSceneDelivery'
import { isScriptSubmission, scriptCommand, scriptWork } from '../agent/scriptScenePlan'
import { canvasScriptRequest, isScenePromptDelivery } from '../../../../electron/shared/canvasScriptReference'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { sendGenerationCanvasAgentMessage } from '../agent/generationCanvasAgentClient'
import { createCanvasReplyPublisher } from '../agent/canvasReplyPublisher'
import { canvasDialogue, conversationContext, directCanvasHistory } from '../agent/directCanvasHistory'
import { promptReceiptRecall } from '../agent/promptReceiptRecall'
import { templateWritingReply } from '../agent/templateWritingReply'
import { directToolFailureReply } from '../agent/directToolFailureReply'
import { sendNativeCanvasMessage, type NativeCanvasAgent, type NativeCanvasSkill } from '../agent/nativeCanvasClient'
import { nativeCanvasStatusLabel } from '../agent/nativeCanvasStatus'
import { nativeCanvasAgentNames } from '../agent/nativeCanvasAgents'
import type { useNextMessageSkill } from '../agent/canvasAssistantPreferences'
import { getCanvasAssistantConnection, startCanvasAssistantTurn, updateCanvasAssistantTurn, type CanvasAssistantTurn } from '../agent/canvasAssistantTurn'
import { canvasTurnSelection } from '../agent/canvasSteerSelection'
import { assistantSessionKey } from '../../ai/assistantRoles'
import { bindDoubaoCanvasThread, getActiveConversationId, getCanvasAssistantRole, updateRoleConversationMessages, isProjectConversationReady, flushPendingConversationWrite } from '../../ai/conversationPersistence'
import { listThreads } from '../../ai/conversationThreads'
import { canvasReplySegment } from '../agent/canvasReplySegment'
import { latestCanvasWriterFailure } from '../agent/canvasWriterRetry'
import { canvasWriterConflictMessage } from '../agent/canvasWriterConflictMessage'
import { canvasToolReply, incompleteReplyText } from '../agent/canvasToolReply'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { CanvasChatActivity, CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { assetCardPrompt } from '../../../../electron/shared/drama/wardrobeEdit'
import { loadAssetFeedbackSource } from '../agent/assetFeedbackSource'
import { canvasChatRecall, noRecall } from '../agent/canvasChatRecall'
import { canvasPromptTask } from '../agent/canvasPromptTask'
import { canvasTaskPlan } from '../agent/canvasTaskPlan'
import { captureImageReview } from '../agent/canvasImageConfirmation'
import { continuedNodeTargets } from '../agent/canvasTaskHistory'
import { captureCanvasResults } from '../agent/canvasResultMemory'
import { canvasFocus, selectedCanvasNodes } from '../../../../electron/shared/canvasFocus'
import { turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import { referencedChatDraft } from '../agent/independentDraft'
import { assertCanvasReplyDelivered } from '../agent/canvasTaskOutcome'
import { createCanvasTurnEvidence } from '../agent/canvasTurnEvidence'
import { canvasFollowupReceipts } from '../agent/canvasFollowupReceipts'
import type { CanvasTaskAnchor } from '../../../../electron/shared/canvasAssistantQueue'
import type { usePetReference } from './pet/petChat'
import { hasFeedbackCardSubject, resolveFeedbackCards } from '../agent/assetFeedbackCards'
import { cardImageDelivery } from '../agent/assetCardDelivery'
import { applyCanvasChatActivity, canvasClarificationHistory, settleCanvasChatActivities } from '../agent/canvasChatMessages'
import { formatCanvasClarification } from '../../../../electron/shared/canvasChat'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import type { AttachmentRequest } from './CanvasAttachmentActions'
import { expandAttachmentAction, needsNodeVideo, pinnedAttachment, scriptNodeAttachment } from '../agent/attachmentActions'
import { isScriptDocumentNode } from '../model/scriptDocument'
import { canvasSkillName, messageWritingSkill } from '../agent/messageWritingSkill'
import type { useDoubaoCanvasAccountSwitch } from './useDoubaoCanvasAccountSwitch'
import type { useNativeCanvasAttachments } from './useNativeCanvasAttachments'
import { canvasAttachmentInScope, doubaoChatAttachmentError, isCanvasPromptDocument, sanitizeCanvasAttachments } from '../../../../electron/shared/canvasAttachments'
import { canvasDocumentContext } from '../agent/canvasDocumentContext'
import { directDocumentContext } from '../agent/directDocumentContext'
import { createCanvasQueueActions, lastQuestionTime, pauseChatQueue } from './useCanvasAssistantQueue'
import { drainNextCanvasMessage } from '../agent/drainNextCanvasMessage'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { LEGACY_NATIVE_CANVAS_SKILL_IDS, type NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import { canRequestShot, type BlockingAssistantTask } from '../../dramaAssets/blockingAssistantTask'
import { dramaContinuationContext } from '../agent/dramaContinuationContext'
import { conversationScope, missingPrevious } from '../agent/canvasConversationScope'

type Approval = { id: string; kind: 'command' | 'file' | 'canvas'; description: string; confirm: (approved: boolean) => Promise<void> }

type SubmitOptions = {
  projectId: string; canvasId: string; roleId: string; activeThreadId: string
  paused: boolean; native: boolean; apiMode?: boolean; agent: NativeCanvasAgent
  selectedModel: string; reasoningEffort?: string; contextWindow?: number
  hermesModel: CanvasQueuedMessage['hermesModel']
  canUseRuntime: () => boolean
  availableSkills: NativeCanvasSkill[]
  nextSkill: ReturnType<typeof useNextMessageSkill>
  files: ReturnType<typeof useNativeCanvasAttachments>
  currentAccount: ReturnType<typeof useDoubaoCanvasAccountSwitch>['currentAccount']
  readConnection: () => ReturnType<typeof getCanvasAssistantConnection>
  getDraft: () => string; setDraft: (value: string) => void
  onDirectSubmit: () => void; setQueueError: (value: string) => void
  prepareReferenceRelease: ReturnType<typeof usePetReference>['prepareReferenceRelease']
  trackPetTurn: (scope: string, messageId: string) => void
}

/** One send path for both assistant surfaces, including queued, shortcut and retried messages. */
export function useCanvasMessageSubmit({
  projectId, canvasId: panelCanvasId, roleId, activeThreadId, paused, native, apiMode, agent, selectedModel,
  reasoningEffort, contextWindow, hermesModel, availableSkills, nextSkill, files, currentAccount,
  canUseRuntime, prepareReferenceRelease,
  readConnection, getDraft, setDraft, onDirectSubmit, setQueueError, trackPetTurn,
}: SubmitOptions) {
  const { selection, consumeSelection, skillId } = nextSkill
  const doubao = native && agent === 'doubao'
  const agentName = nativeCanvasAgentNames[agent]
  const mounted = React.useRef(true)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const canSendQueued = React.useCallback((row: CanvasQueuedMessage) => {
    if (!canUseRuntime()) return false
    const project = useProjectCanvasStore.getState()
    const thread = listThreads(projectId, 'generation', Date.now(), roleId).find(item => item.id === activeThreadId)
    const askedAt = lastQuestionTime(thread?.messages.at(-1), row.canvasId)
    if (askedAt !== undefined && row.createdAt < askedAt && !row.canvasChoice && !row.independent) return false
    if (doubao) {
      const account = currentAccount(row.id)
      if (!account || thread?.doubaoAccountKey !== account) return false
    }
    return !!activeThreadId && getDesktopActiveProjectId() === projectId && project.projectId === projectId &&
      isProjectConversationReady(projectId) && useProjectTaskHistoryState.getState().resettingProjectId !== projectId &&
      !getCanvasAssistantConnection(projectId, roleId, activeThreadId).turn && !row.attachmentError &&
      (project.activeCanvasId === row.canvasId || !!getDesktopBridge()?.nativeCanvas?.reserveTurn && project.canvases.some(c => c.id === row.canvasId)) &&
      (!native && !apiMode || roleId === canvasNativeAssistantRoleId(row.canvasId, apiMode ? 'dopi' : agent))
  }, [projectId, roleId, activeThreadId, native, apiMode, agent, doubao, currentAccount, canUseRuntime])
  const submit = React.useCallback(function submitMessage(request: string | BlockingAssistantTask, queued?: CanvasQueuedMessage, fromDraft = true, retry?: WorkbenchAiMessage,
    canvasChoice: CanvasChoiceReply | undefined = retry?.canvasChoice ?? queued?.canvasChoice,
    draftTarget?: Pick<CanvasQueuedMessage, 'independent' | 'operationCanvasId' | 'pinnedNodeId' | 'pinnedWireSide' | 'pinnedReferenceId' | 'selectedNodeIds'> & Partial<AttachmentRequest>): boolean {
    const action = queued?.attachmentAction ?? retry?.attachmentAction ?? draftTarget?.attachmentAction
    const direct = !!(draftTarget?.attachmentAction || draftTarget?.attachments?.length)
    const { text: body, shot } = typeof request === 'string' ? { text: request, shot: retry?.blockingShotTarget } : request
    const canvasId = queued?.canvasId ?? panelCanvasId
    if (readConnection().turn || (queued ? !canSendQueued(queued) : paused || (fromDraft && files.blocked))) return false
    const origin = useProjectCanvasStore.getState()
    const visible = getCanvasAssistantRole() === roleId && getActiveConversationId('generation') === activeThreadId && origin.activeCanvasId === canvasId
    if (!queued && (getDesktopActiveProjectId() !== projectId || origin.projectId !== projectId || !visible)) return false
    const thread = listThreads(projectId, 'generation', Date.now(), roleId).find(thread => thread.id === activeThreadId)
    if (!thread || !activeThreadId) return false
    if (retry?.canvasRequest && retry.canvasRequest.canvasId !== canvasId) {
      setQueueError(chatText('请回到原画布重发这条消息。', 'Return to the original canvas to resend this message.'))
      return false
    }
    const expectedDoubaoAccount = doubao ? currentAccount(queued?.id) : undefined
    if (doubao && (!expectedDoubaoAccount ||
        (thread.doubaoAccountKey && thread.doubaoAccountKey !== expectedDoubaoAccount))) return false
    const { hold: holdQueued, remove: removeQueued } = createCanvasQueueActions(projectId, canvasId, roleId, activeThreadId)
    const canvas = useGenerationCanvasStore.getState()
    const visibleCanvas = origin.activeCanvasId === canvasId
    const stored = visibleCanvas ? undefined : origin.canvases.find(c => c.id === canvasId)?.snapshot
    if (!visibleCanvas && !stored) return false
    const nodes = (stored ?? canvas).nodes
    const history = queued ? thread.messages : canvas.generationAiMessages
    const userMessageIndex = retry ? history.findIndex(message => message.id === retry.id) : history.length
    if (userMessageIndex < 0) return false
    const api = queued ? queued.hermesModel : hermesModel
    const directVendorKey = apiMode ? api?.vendorKey : undefined
    if (directVendorKey && retry?.canvasRequest?.directVendorKey && retry.canvasRequest.directVendorKey !== directVendorKey) {
      setQueueError(chatText('此消息使用了其他 API 服务，请切回原服务重试，或新写一条消息。', 'This message used another API. Switch back to retry or write a new message.'))
      return false
    }
    const context = doubao && !thread.doubaoAccountKey ? [] : conversationContext(history.slice(0, userMessageIndex), body, directVendorKey)
    const { independent, operationCanvasId, notice } = action || shot || canvasChoice || !fromDraft && !retry && !queued ? {} : conversationScope({
      text: body.trim() ? body : '请查看这些附件。', canvasId,
      previousCanvasId: origin.previousCanvasId, saved: !!(retry || queued),
      operationCanvasId: queued?.operationCanvasId ?? retry?.canvasRequest?.operationCanvasId ?? draftTarget?.operationCanvasId,
      history: context,
      enabled: queued?.independent ?? draftTarget?.independent ?? retry?.canvasRequest?.independent,
      linked: !!(queued?.pinnedNodeId || draftTarget?.pinnedNodeId || retry?.canvasRequest?.pinnedNodeId),
      hasSelection: !!(queued?.pinnedNodeId || draftTarget?.pinnedNodeId || retry?.canvasRequest?.pinnedNodeId ||
        (queued?.selectedNodeIds ?? draftTarget?.selectedNodeIds ?? retry?.retrySelectedNodeIds ?? canvas.selectedNodeIds).length),
      fresh: !!(queued ? queued.attachments?.length : retry ? retry.attachments?.length : files.availableCount),
    })
    if (notice || operationCanvasId && !origin.canvases.some(c => c.id === operationCanvasId)) {
      if (queued) holdQueued(notice || missingPrevious, queued.id)
      else setQueueError(notice || missingPrevious)
      return !!queued
    }
    const skipCurrent = !!(independent || operationCanvasId)
    if (independent && independent.instruction.length > 256_000) {
      const error = chatText('原稿和要求合并后过长，请拆开后重发。', 'The draft and instructions are too long together. Split them and resend.')
      if (queued) holdQueued(error, queued.id)
      else setQueueError(error)
      return !!queued
    }
    // Past independent content is not an implicit target for later canvas edits.
    let boundary = context.length - 1
    while (boundary >= 0 && !context[boundary].canvasRequest?.independent) boundary--
    const priorHistory = boundary < 0 ? context : context.slice(boundary + 2)
    const pinnedNodeId = skipCurrent ? undefined : queued?.pinnedNodeId ?? draftTarget?.pinnedNodeId ?? retry?.canvasRequest?.pinnedNodeId
    const wireSide = skipCurrent ? undefined : queued?.pinnedWireSide ?? draftTarget?.pinnedWireSide ?? retry?.canvasRequest?.wireSide
    const pinnedReferenceId = skipCurrent ? undefined : queued?.pinnedReferenceId ?? draftTarget?.pinnedReferenceId ?? retry?.canvasRequest?.pinnedReferenceId
    const releaseReference = prepareReferenceRelease(canvasId, pinnedNodeId, wireSide, pinnedReferenceId)
    const pin = pinnedNodeId ? nodes.find(node => node.id === pinnedNodeId) : undefined
    let attachments: ReturnType<typeof sanitizeCanvasAttachments> = []
    try {
      if (retry?.nativeSkill && !availableSkills.some(skill => skill.id === retry.nativeSkill!.id)) throw new Error(chatText('原消息使用的 Skill 当前不可用，请重新选择后发送。', 'The previous skill is unavailable. Choose another before sending.'))
      attachments = sanitizeCanvasAttachments(queued ? queued.attachments : retry ? retry.attachments : direct ? draftTarget?.attachments : fromDraft ? files.snapshot() : [])
      if (pin && isScriptDocumentNode(pin) && !attachments.some(file => file.source?.nodeId === pin.id))
        attachments = sanitizeCanvasAttachments([...attachments, scriptNodeAttachment(pin, projectId, canvasId)])
      const attachmentError = doubaoChatAttachmentError(native ? agent : undefined, attachments, body)
      if (attachmentError) throw new Error(attachmentError)
      if (attachments.some(item => item.source && (item.source.projectId !== projectId || item.source.canvasId !== canvasId))) throw new Error(chatText('节点附件不属于当前画布，请重新添加。', 'These node attachments are from a different canvas. Add them again.'))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (mounted.current && visible) setQueueError(reason)
      if (queued) { holdQueued(reason, queued.id); return true }
      return false
    }
    if (!body.trim() && !attachments.length) return false
    const text = body.trim() ? body : '请查看这些附件。'
    const threadId = activeThreadId
    if (shot && !canRequestShot(shot, canvasId, canvas.nodes)) {
      setQueueError(chatText('请回到原画布，确认目标视频节点已解锁并保留镜头内容。', 'Return to the original canvas. Check that the target video node is unlocked and still has its shot content.'))
      return false
    }
    const failedReply = native && agent === 'codex' && retry ? latestCanvasWriterFailure(history, retry.id) : undefined
    const attachedNodes = new Set(attachments.flatMap(item => item.source ? [item.source.nodeId] : []))
    if (pinnedNodeId && !pin) {
      const reason = chatText('引用的节点已经移除，请重新选择。', 'The referenced node was removed. Select another.')
      if (queued) holdQueued(reason, queued.id)
      else setQueueError(reason)
      return !!queued
    }
    const selectionIds = skipCurrent ? [] : shot ? [shot.nodeId] : pinnedNodeId ? [pinnedNodeId] : queued ? queued.selectedNodeIds ?? []
      : retry ? history[userMessageIndex + 1]?.retrySelectedNodeIds ?? (retry.canvasRequest?.revisionNodeId ? [retry.canvasRequest.revisionNodeId] : []) : draftTarget?.selectedNodeIds ?? canvas.selectedNodeIds
    const availableNodeIds = (retry || queued) && selectionIds.length && new Set(nodes.map(n => n.id))
    if (availableNodeIds && selectionIds.some(id => !availableNodeIds.has(id))) {
      const reason = chatText('原消息引用的节点已移除，请重新指定。', 'A node referenced by the original message was removed. Select another.')
      if (queued) holdQueued(reason, queued.id)
      else setQueueError(reason)
      return !!queued
    }
    // File icons carry an original attachment. Selecting their empty text shell
    // as another input can send the agent down the text-node reading path.
    const selectedNodeIds = skipCurrent ? [] : [...new Set([...selectionIds, ...attachedNodes])]
      .filter(id => !attachedNodes.has(id) || !isScriptDocumentNode(nodes.find(node => node.id === id)))
    const submittedScript = !skipCurrent && !action && !shot && !canvasChoice && isScriptSubmission(text, attachments.some(isCanvasPromptDocument))
    const recall = skipCurrent || action || shot || canvasChoice || submittedScript || attachments.length || doubao && !thread.doubaoAccountKey ? ''
      : canvasChatRecall(text, context, { projectId, canvasId, roleId,
          previousCanvasId: !queued && !retry && visibleCanvas ? origin.previousCanvasId : undefined })
    const documentContext = operationCanvasId || action || shot || recall || doubao && !thread.doubaoAccountKey ? undefined
      : (directVendorKey && !attachments.length
          ? directDocumentContext(context, text, projectId, canvasId, directVendorKey, canvasChoice) : undefined)
        ?? canvasDocumentContext(independent ? context : priorHistory, text, attachments, projectId, canvasId, canvasChoice, !!independent)
    const hasDocumentRequest = documentContext?.documents.length && !documentContext.implicit
    const lastReply = context.at(-1)
    const lastQuestion = lastReply?.role === 'assistant' ? lastReply.canvasActivity?.filter(activity => activity.question).at(-1)?.question : undefined
    const selectedSkill = independent?.source?.nativeSkill ?? (queued ? queued.nativeSkill : retry ? retry.nativeSkill : direct ? draftTarget?.nativeSkill : fromDraft ? messageWritingSkill(text, availableSkills, skillId, skipCurrent ? [] : priorHistory) : undefined)
    let instruction = independent?.instruction ?? text
    if (action) {
      try {
        if (action === 'reverse' && native && (agent === 'doubao' || agent === 'doubaocli'))
          throw new Error(chatText('当前豆包画布连接无法读取图片，请切换到支持识图的助手后再反推。', 'This Doubao connection cannot read images. Switch to a vision-capable assistant before extracting a prompt.'))
        instruction = expandAttachmentAction(action, attachments, stored?.nodes ?? canvas.nodes, selectedSkill && canvasSkillName(selectedSkill))
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        if (queued) holdQueued(reason, queued.id)
        else setQueueError(reason)
        return !!queued
      }
    }
    const requestContext = {
      attachments, allowLocalLayout: visibleCanvas && !attachments.length && !selectedSkill && !pinnedNodeId,
      projectId,
      text, history: doubao && !thread.doubaoAccountKey ? [] : priorHistory, canvasId, nodes, selected: selectedNodeIds, choice: canvasChoice,
      attachedId: pinnedNodeId ?? (attachedNodes.size === 1 ? [...attachedNodes][0] : undefined),
      fresh: !!(attachments.length || selectedSkill || doubao && !thread.doubaoAccountKey),
    }
    const purpose = turnPurpose(text)
    const template = !CANVAS_EDITION && !skipCurrent && !action && !shot && !recall && !submittedScript && templateWritingReply(requestContext)
    const reading = !template && !skipCurrent && !action && !shot && !canvasChoice && !recall &&
      (submittedScript ? !scriptWork(scriptCommand(text)) : purpose.textTask && !canvasScriptRequest(text))
    const explanation = !operationCanvasId && !action && !shot && !canvasChoice && !recall && !attachments.length &&
      !selectedSkill && !hasDocumentRequest && directToolFailureReply(text, context, canvasId, directVendorKey)
    const skipCanvas = skipCurrent || action || shot || recall || submittedScript || reading || explanation
    if (!skipCanvas && !template && !retry && !selectedNodeIds.length)
      selectedNodeIds.push(...continuedNodeTargets(requestContext))
    const lookup = !CANVAS_EDITION && !skipCurrent && !action && !shot && !recall && !submittedScript &&
      promptReceiptRecall(requestContext)
    const plan: ReturnType<typeof canvasTaskPlan> | undefined = template ? { prompt: { instruction: template } } : lookup ? { local: lookup } :
      skipCanvas ? undefined : canvasTaskPlan(requestContext, { layoutOnly: CANVAS_EDITION })
    const task = skipCanvas || plan?.local ? undefined : plan?.prompt ?? canvasPromptTask(requestContext)
    if (task?.error) {
      if (queued) holdQueued(task.error, queued.id)
      else setQueueError(task.error)
      return !!queued
    }
    if (task) instruction = task.instruction
    const { feedback, promptEdit } = task ?? {}
    const backgroundSelection = task?.revisionNodeId
      ? (stored ?? canvas).selectedNodeIds?.filter(id => id !== task.revisionNodeId) : undefined
    const initialMode = independent ? 'independent' as const : recall ? 'history' as const : reading || plan?.revision ? 'readOnly' as const : feedback?.mode
    // A bare "贴给我" is also treated as read-only asset feedback. Honor that permission
    // while keeping the requested working scene independent of any asset rewrite.
    const singleDraft = feedback?.mode === 'prompt' && !selectedNodeIds.length && !feedback.source &&
      !feedback.target && !feedback.competingNodes && !feedback.reference && isScenePromptDelivery(text)
    const script = CANVAS_EDITION || template || plan?.local || skipCanvas || promptEdit || (feedback && !singleDraft) || canvasChoice || attachments.length || hasDocumentRequest
      ? undefined : readCanvasScriptScene(text, projectId, () => isCreationProjectReady(projectId) && origin.projectId === projectId
        ? useWorkbenchStore.getState().workbenchDocument : undefined)
    if (script && 'error' in script) {
      const reason = i18n.t('generationCommon.scriptScene.' + script.error, { scene: script.code })
      if (queued) holdQueued(reason, queued.id)
      else setQueueError(reason)
      return !!queued
    }
    const sceneReference = script?.sceneReference
    const clarification = !operationCanvasId && !action && !shot && !initialMode && !promptEdit && !sceneReference && !documentContext?.fresh && lastQuestion ? canvasClarificationHistory(priorHistory, canvasId, canvasChoice) : []
    const followupReference = clarification.length && canvasChoice && lastReply?.id === canvasChoice.messageId &&
      lastQuestion?.id === canvasChoice.questionId && lastQuestion.referenceNodeId && !requestContext.fresh
      ? nodes.find(node => node.id === lastQuestion.referenceNodeId) : undefined
    const referenceNode = feedback?.target ?? followupReference ?? (plan?.revision && nodes.find(node => node.id === plan.revision?.nodeId))
    const priorDocuments = sceneReference ? [] : documentContext?.documents ?? []
    let delivery: ScriptDelivery | undefined
    let askedDirection = false
    const evidence = createCanvasTurnEvidence(operationCanvasId || canvasId, instruction, selectedNodeIds)
    let truncated = false
    let cardDelivery: ReturnType<typeof cardImageDelivery> | undefined
    const snapshot = native || apiMode ? null : skipCurrent ? { nodes: [], edges: [], groups: [], selectedNodeIds }
      : { ...(stored ?? canvas.readDocumentSnapshot()), selectedNodeIds }
    const userId = failedReply && retry ? retry.id : queued && !history.some(message => message.id === queued.id) ? queued.id : crypto.randomUUID()
    let replyId: string = failedReply?.id ?? crypto.randomUUID(), fullContent = '', previousContent = ''
    let completionStatus: 'pending' | 'done' | 'error' | 'cancelled' = 'pending'
    let releaseOnCompletion = false
    const replyIds = new Set<string>([replyId])
    const skillSnapshot = selection
    const update = (updater: Parameters<typeof updateRoleConversationMessages>[3]) => updateRoleConversationMessages('generation', roleId, threadId, updater, projectId)
    const receipts = !native && !apiMode ? canvasFollowupReceipts(projectId, roleId, threadId, update) : undefined
    const remember = (task: CanvasTaskAnchor) => update(rows => rows.map(row => row.id === userId && row.canvasRequest?.canvasId === canvasId
      ? { ...row, canvasRequest: { ...row.canvasRequest, task } } : row))
    let cancelled = false, accepted = false
    let cancelProvider: ((waitForRelease?: boolean) => void | Promise<void>) | undefined
    let hostRelease: Promise<void> | undefined
    let finishHandover: (() => void) | undefined
    let continueHandover = true
    // Preserve every delta for follow-up boundaries. Only the intermediate UI snapshots can be combined.
    const publisher = createCanvasReplyPublisher(() => {
      const id = replyId
      const content = canvasToolReply(canvasReplySegment(fullContent, previousContent), true).text
      update(current => current.map(message => message.id === id ? { ...message, content, status: 'pending' } : message))
    })
    const turn = { projectId, canvasId, operationCanvasId, roleId, threadId, scope: JSON.stringify([projectId, canvasId, roleId, threadId]), assetFeedback: initialMode, model: queued?.model ?? selectedModel, reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort,
      assetCard: undefined as CanvasAssistantTurn['assetCard'], contextWindow: queued ? queued.contextWindow : contextWindow,
      hermesModel: queued?.hermesModel || hermesModel,
      flushReply: publisher.flush,
      turnSelection: undefined as CanvasAssistantTurn['turnSelection'],
      assetFeedbackNodeId: referenceNode?.id,
      async stopForScopeChange() {
        if (cancelled || !cancelProvider) throw new Error(chatText('当前回复状态已变化，请重新发送', 'Reply status changed. Send again.'))
        const finished = new Promise<void>(resolve => { finishHandover = resolve })
        turn.cancel(undefined, true)
        await finished
        await hostRelease
        if (!continueHandover) throw new Error(chatText('已停止自动续发，消息仍保留在队列', 'Automatic follow-up stopped. Your message is still queued.'))
      },
      cancel(reason?: string, waitForRelease = false) {
        if (cancelled) { if (!waitForRelease) continueHandover = false; return }
        publisher.flush()
        publisher.dispose()
        cancelled = true
        if (reason) update(current => current.map(message => message.id === replyId
          ? applyCanvasChatActivity(message, { id: 'stop-' + replyId, kind: 'notice', toolName: 'canvas.turn',
            label: chatText('停止原因', 'Stop reason'), message: reason, status: 'cancelled' }, { projectId, canvasId }) : message))
        updateCanvasAssistantTurn(turn, { status: chatText('正在停止…', 'Stopping…'), steer: null })
        if (waitForRelease) hostRelease = Promise.resolve(cancelProvider?.(true))
        else void cancelProvider?.()
      }, prepareFollowup(row: CanvasQueuedMessage, interrupted = false) {
      publisher.flush()
      const originalId = replyId, boundaryPrefix = fullContent, original = canvasToolReply(canvasReplySegment(fullContent, previousContent))
      const advance = evidence.prepare(row.text)
      if (!original.unfinished) original.text = evidence.verify(original.text)
      return () => {
        receipts?.check(row.id)
        publisher.flush()
        const restoreEvidence = advance(), priorContent = previousContent
        const segment = canvasToolReply(canvasReplySegment(fullContent, boundaryPrefix), completionStatus === 'pending')
        const content = completionStatus === 'done' ? evidence.verify(segment.text) : segment.text
        const nextReplyId = crypto.randomUUID()
        const followupId = thread.messages.some(message => message.id === row.id) ? crypto.randomUUID() : row.id
        update(current => current.flatMap(message => message.id !== originalId ? [message] : [
          interrupted ? { ...settleCanvasChatActivities(message, 'cancelled'), content: original.text, status: 'cancelled' as const }
            : { ...message, content: original.unfinished ? incompleteReplyText(original.text, !!independent) : original.text, status: original.unfinished ? 'error' as const : 'done' as const },
          { id: followupId, role: 'user' as const, content: row.text, createdAt: Date.now(),
            canvasRequest: { canvasId, pinnedNodeId: row.pinnedNodeId, pinnedReferenceId: row.pinnedReferenceId, wireSide: row.pinnedWireSide },
            ...(row.canvasChoice && { canvasChoice: row.canvasChoice }) },
          { id: nextReplyId, role: 'assistant' as const, content, status: completionStatus, ...(truncated && { truncated }), createdAt: Date.now() },
        ]))
        replyId = nextReplyId; previousContent = boundaryPrefix; replyIds.add(nextReplyId)
        receipts?.accepted({ row, user: followupId, reply: nextReplyId, original: originalId, rollback() {
          publisher.flush()
          restoreEvidence()
          replyIds.delete(nextReplyId)
          replyId = originalId
          previousContent = priorContent
          if (visible) trackPetTurn(turn.scope, originalId)
        } })
        // The final reply can precede the acknowledgement. Recheck after the caller removes the queued row.
        if (releaseOnCompletion) queueMicrotask(() => releaseReference?.(replyIds))
        if (visible) trackPetTurn(turn.scope, nextReplyId)
      }
    } }
    const finish = startCanvasAssistantTurn(turn, apiMode ? chatText('正在连接 Dopi API…', 'Connecting to Dopi API…') : native ? chatText('正在连接 {1}…', 'Connecting to {1}…', agentName) : '')
    if (!finish) return false
    if (visible) trackPetTurn(turn.scope, replyId)
    if (expectedDoubaoAccount && !thread.doubaoAccountKey && !thread.messages.length && !thread.canvasQueue?.length) {
      bindDoubaoCanvasThread(projectId, roleId, threadId, expectedDoubaoAccount)
    }
    if (!queued && fromDraft) { files.reserve(attachments); setDraft('') }
    if (direct) files.reserve(attachments)
    if (!queued) onDirectSubmit()
    const pendingReply: WorkbenchAiMessage = { id: replyId, role: 'assistant', content: '', status: 'pending', createdAt: failedReply?.createdAt ?? Date.now() }
    update(current => failedReply ? current.map(message => message.id === replyId ? pendingReply : message) : [...current, { id: userId, role: 'user', content: text, createdAt: Date.now(),
      canvasRequest: independent ? { canvasId, directVendorKey, independent: true } : { canvasId, directVendorKey, operationCanvasId, pinnedNodeId, pinnedReferenceId, wireSide, revisionNodeId: task?.revisionNodeId, parentUserId: task?.parentUserId,
        ...(backgroundSelection?.length === 1 && { backgroundSelectedNodeId: backgroundSelection[0] }) },
      ...(canvasChoice && { canvasChoice }), ...(shot && { blockingShotTarget: shot }),
      ...(action && { attachmentAction: action }),
      ...(attachments.length ? { attachments: attachments.map(item => ({ ...item, sizeBytes: item.sizeBytes || 0, status: 'ready' as const,
        ...(item.source && ((pinnedNodeId && item.source.nodeId === pinnedNodeId) ||
          retry?.attachments?.some(file => file.id === item.id && file.fromWire)) ? { fromWire: true as const } : {}) })) } : {}),
      ...(selectedSkill ? { nativeSkill: { id: selectedSkill.id, name: canvasSkillName(selectedSkill) } } : {}) }, pendingReply])
    const onSteerReady = (steer: NativeCanvasSteer | null, steerMode?: 'interrupt') => {
      // Some transports restart a steered message with the previous host context.
      // A scene excerpt belongs exclusively to this request. Drain the queue as fresh turns.
      if (!cancelled) updateCanvasAssistantTurn(turn, { steer: skipCurrent || sceneReference || delivery || recall || promptEdit || initialMode === 'cardGenerate' ? null : steer, steerMode })
    }
    const onAccepted = () => {
      accepted = true
      if (script) onCanvasActivity(script.notice)
      if (queued) removeQueued(queued.id)
      else if (failedReply && thread.canvasQueue?.some(row => row.id === userId && row.canvasId === canvasId)) removeQueued(userId)
      else if (fromDraft) { consumeSelection(skillSnapshot); files.consume(attachments) }
      else if (direct) files.consume(attachments)
    }
    const onContent = (_delta: string, content: string) => {
      if (cancelled) return
      fullContent = content
      publisher.schedule()
    }
    let pendingReview: Promise<void> | undefined
    const showActivity = (activity: CanvasChatActivity) => {
      update(current => {
        const target = current.find(message => replyIds.has(message.id) && message.canvasActivity?.some(item => item.id === activity.id))?.id || replyId
        return current.map(message => message.id === target ? applyCanvasChatActivity(message, activity, { projectId, canvasId }) : message)
      })
    }
    const onCanvasActivity = (activity: CanvasChatActivity) => {
      if (cancelled) return
      activity = captureCanvasResults(activity, { projectId, canvasId })
      if (activity.toolName === 'canvas.stalled' && activity.status === 'error') {
        turn.cancel(activity.message || chatText('已停止重复尝试，请核对当前进度。', 'Repeated attempts stopped. Check the current progress.'))
        return
      }
      evidence.record(activity)
      cardDelivery?.accept(activity)
      publisher.flush()
      if (activity.cardNameRequested) askedDirection = true
      if (activity.question && activity.kind === 'question') {
        askedDirection = true
        const question = activity.question
        activity = { ...activity, finishedAt: activity.finishedAt ?? Date.now(), question: { ...question, originCanvasId: canvasId,
          ...(referenceNode && turn.assetFeedback === 'readOnly' && activity.toolName === 'oxlyc_ask_user' && { referenceNodeId: referenceNode.id }),
          ...(feedback && turn.assetFeedback !== 'readOnly' && activity.toolName === 'oxlyc_ask_user' && { directionCanvasId: canvasId,
            directionNodeId: question.directionNodeId || feedback.target?.id }) } }
        if (activity.toolName === 'oxlyc_ask_user' && activity.status === 'done' && replyIds.size === 1 && !cardDelivery) {
          if (pendingReview) return
          const review = captureImageReview(requestContext, question)
          if (review) {
            pendingReview = review.then(anchor => {
              if (cancelled || replyIds.size !== 1) return
              remember(anchor)
              showActivity(activity)
            }, error => {
              if (cancelled || replyIds.size !== 1) return
              showActivity({ ...activity, kind: 'notice', status: 'error', question: undefined,
                label: chatText('未能核对资产卡，未写入', 'Asset card not verified. Nothing was saved.'), message: error instanceof Error ? error.message : String(error) })
            })
            return
          }
        }
      }
      if (activity.toolName === 'oxlyc_install_canvas_skill' && activity.status === 'done') window.dispatchEvent(new Event('oxlyc-canvas-skills-changed'))
      if (activity.promptPreview && activity.status === 'done') window.dispatchEvent(new CustomEvent('oxlyc-drama-prompt-preview', { detail: projectId }))
      if (activity.cardPromptSaved) void import('../../dramaAssets/librarySession').then(({ getLibrarySession }) => getLibrarySession(projectId).load())
      showActivity(activity)
    }
    const onStatus = (label: string) => { if (!cancelled) updateCanvasAssistantTurn(turn, { status: nativeCanvasStatusLabel(label) }) }
    const onCancelReady = (cancel: (waitForRelease?: boolean) => void | Promise<void>) => {
      cancelProvider = cancel
      if (cancelled) cancel()
    }
    const onApproval = (event: Approval, legacyRead = false) => {
      // Compatibility for an already-connected native runtime. New host turns authorize centrally.
      const approved = !independent && event.kind === 'canvas' && !cancelled && readConnection().turn === turn && (legacyRead || !turn.assetFeedback && !askedDirection)
      void event.confirm(approved).catch(error => {
        if (!approved || cancelled) return
        turn.cancel(chatText('执行授权未送达：', 'Authorization could not be delivered: ') + (error instanceof Error ? error.message : String(error)))
      })
    }
    const restoreUnsentDraft = () => {
      if (queued || !fromDraft || cancelled || !mounted.current || getDraft()) return
      const current = useProjectCanvasStore.getState()
      if (getDesktopActiveProjectId() === projectId && current.projectId === projectId && current.activeCanvasId === canvasId &&
          getCanvasAssistantRole() === roleId && getActiveConversationId('generation') === threadId) setDraft(body)
    }
    const send = async () => {
      if (explanation || recall === noRecall) {
        onAccepted()
        return { text: explanation || noRecall }
      }
      if (plan?.local) {
        onAccepted()
        onStatus(chatText('正在核对本轮任务…', 'Checking this task…'))
        return { text: await plan.local({ remember, report: onCanvasActivity, cancelled: () => cancelled }) }
      }
      if (plan?.revision) remember(plan.revision)
      const bridge = getDesktopBridge()?.nativeCanvas
      if (queued?.nativeSkill && !LEGACY_NATIVE_CANVAS_SKILL_IDS.some(id => id === queued.nativeSkill!.id)) {
        const skills = await bridge?.skills?.() ?? availableSkills
        if (!skills.some(skill => skill.id === queued.nativeSkill!.id))
          throw new Error(chatText('这条排队消息的 Skill 已删除或不可用。请重新选择 Skill 后再发送。', 'The queued skill is missing or unavailable. Select a skill again before sending.'))
      }
      if (cancelled) return { text: '' }
      let feedbackMode = initialMode
      // The image stays on its original chat bubble. Restore it only for the
      // corresponding local card selection, without consuming a new draft.
      const inherited = independent?.source?.attachments?.filter(file => !file.fromWire) ?? task?.cardImages
      let turnAttachments = !attachments.length && inherited?.length ? sanitizeCanvasAttachments(inherited) : attachments
      if (pin && !turnAttachments.length && !action && !shot && !canvasChoice && !promptEdit && !selectedSkill &&
          (!feedbackMode || feedbackMode === 'readOnly') && needsNodeVideo(pin, body)) {
        const video = await pinnedAttachment(pin, projectId, canvasId)
        if (cancelled) return { text: '' }
        const current = useProjectCanvasStore.getState()
        const source = current.activeCanvasId === canvasId ? useGenerationCanvasStore.getState() :
          current.canvases.find(item => item.id === canvasId)?.snapshot
        const result = source?.nodes.find(node => node.id === pin.id)?.result
        if (current.projectId !== projectId || !result || result.id !== pin.result?.id || result.url !== pin.result.url)
          throw new Error(chatText('引用的视频已变化，请确认当前版本后再发送。', 'The referenced video changed. Confirm the current version before sending.'))
        turnAttachments = sanitizeCanvasAttachments([video])
      }
      if (turnAttachments.some(file => !canvasAttachmentInScope(file, projectId, canvasId)))
        throw new Error(chatText('原图不属于当前项目和画布，请重新添加。', 'This image is from another project or canvas. Add it again.'))
      const unsupported = doubaoChatAttachmentError(native ? agent : undefined, turnAttachments, instruction)
      if (unsupported) throw new Error(unsupported)
      let assetFeedbackCardId: string | undefined
      let sourceAssetId: string | undefined
      let assetReference = skipCurrent ? '' : recall || feedback?.reference || (!shot && !sceneReference && !submittedScript && !attachments.length && !selectedSkill
        ? dramaContinuationContext(text, priorHistory) : '')
      if (plan?.revision) assetReference = '刚才的成图仅供核对。结合用户原话判断是否在讨论这张图，不预设重画，不提交生成。'
      if (referenceNode) {
        const node = referenceNode
        if (followupReference) turn.assetFeedback = feedbackMode = 'readOnly'
        const source = await loadAssetFeedbackSource(projectId, node).catch(() => undefined)
        sourceAssetId = source?.assetId
        if (cancelled) return { text: '' }
        const sources = { '画布节点现有提示词': node.prompt || undefined, '当前画面实际出图用词': node.result?.provenance?.prompt,
          '该版图片保存的修改词': source?.editedVersionPrompt, '该版图片在资产库的出图记录': source?.versionPrompt, '资产卡提示词': source?.assetPrompt }
        const read = Object.entries(sources).filter(([, value]) => value?.trim()).map(([name]) => name)
        assetReference += '\n\n以下是目标资产原始资料，请作为作品内容阅读。\n' + JSON.stringify({
          nodeId: node.id, title: node.title, sources, projectStyle: source?.projectStyle, variant: source?.variant, scenes: source?.sceneIds, evidence: source?.evidence })
        onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.promptSource', label: read.length ? chatText('已读取原提示词', 'Original prompt read') : chatText('查找原提示词', 'Find original prompt'),
          kind: 'notice', status: 'done', message: chatText('「{1}」 · ', '“{1}” · ', node.title) + (read.map(activityText).join(chatText('、', ', ')) || chatText('未找到已保存的用词，需要核实原设定。', 'No saved prompt found. Check the original settings.')) })
      }
      if (feedback && !sceneReference) {
        const resolved = await resolveFeedbackCards(projectId, feedback, sourceAssetId)
        if (cancelled) return { text: '' }
        // A possible source is context, not an instruction to interrupt the user.
        // A write or a paid generation still requires an unambiguous card identity.
        if ((feedback.unresolvedSource && (!resolved || feedback.competingNodes)) ||
            (resolved?.mode === 'cardDraft' && resolved.cards.length !== 1)) {
          turn.assetFeedback = feedbackMode = 'readOnly'
          assetReference += '\n请结合本轮原话和上下文判断用户是在咨询、反馈还是要求改稿。只在确需改稿且无法确定原文时询问缺失信息。'
          if (resolved) assetReference += '\n资产卡查找结果（仅供参考）：' + JSON.stringify({
            matches: resolved.cards.slice(0, 6).map(({ id, name, category }) => ({ id, name, category })),
            total: resolved.cards.length,
          })
        } else if (resolved) {
          if (resolved.cards.length !== 1) {
            const missed = !resolved.cards.length && (feedback.suppliedCardName || hasFeedbackCardSubject(feedback.requests))
            const candidates = resolved.cards.length ? resolved.cards : missed ? [] : resolved.directory
            const options = (candidates.length <= 6 ? candidates : []).map(card => ({ id: card.id, label: card.name,
              value: '所指资产卡「' + card.name + '」[' + card.id + ']' }))
            onAccepted()
            if (options.length) onCanvasActivity({ id: crypto.randomUUID(), toolName:'canvas.feedback', kind:'question',
              label:chatText('选择资产卡', 'Choose asset card'),status:'done',question:{id:crypto.randomUUID(),directionCanvasId:canvasId,promptTarget:true,prompt:'你指的是哪张正式资产卡？',options} })
            onCanvasActivity({id:crypto.randomUUID(),toolName:'canvas.feedbackCard',label:chatText('等待确认资产卡', 'Waiting for asset card confirmation'),status:'done',feedbackCanvasId:canvasId,
              ...(resolved.directory.length && { cardNameRequested: true as const })})
            if (!resolved.directory.length) return { text: chatText('当前项目的全剧资产库没有在用的资产卡。', 'This project has no active asset cards.') }
            if (missed) return { text: chatText('当前全剧资产库没有匹配的资产卡。请回复“我选”加卡名，或检查卡片是否已归档。', 'No matching cards. Reply with the full card name or check archived cards.') }
            if (!options.length) return { text: chatText('有 {1} 张可能的资产卡。请回复“我选”加卡名，也可以附上类别或版本。', 'Possible matches: {1}. Reply with the full card name and optionally the category or version.', candidates.length) }
            return { text: resolved.mode === 'cardGenerate' ? chatText('请选择要参考的资产卡。选好后将用原图生成一张候选图，保留原定稿。', 'Choose a reference card to create a candidate from the original image. The approved image will be kept.')
              : chatText('请选择目标资产卡，也可以补充卡名或版本。', 'Choose the target asset card or specify its name or version.') }
          }
          const card = resolved.cards[0]
          turn.assetFeedback = feedbackMode = resolved.mode
          turn.assetCard = {id:card.id, directory:resolved.directory}
          assetFeedbackCardId = card.id
          onCanvasActivity({id: crypto.randomUUID(), toolName:'canvas.feedbackCard', label:chatText('定位资产卡', 'Locate asset card'), feedbackCanvasId:canvasId,
            status:'done', message:chatText('全剧资产库 · ', 'Project asset library · ')+card.name})
          const prompt = assetCardPrompt(card)
          if (resolved.mode === 'cardGenerate' && (turnAttachments.length !== 1 || turnAttachments[0].kind !== 'image'))
            throw new Error(chatText('本次图生图需要一张明确的底图。请附上一张图片并说明要调整的资产和生成要求。', 'Attach one reference image and specify the asset and changes you want.'))
          if (resolved.mode === 'cardGenerate')
            cardDelivery = cardImageDelivery({ projectId, canvasId, card, base: turnAttachments[0] }, onCanvasActivity,
              (nodeId, resultId, mediaKey) => remember({ stage: 'generated', nodeId, resultId, mediaKey, sourceId: task?.parentUserId ?? userId,
                cardId: card.id, cardName: card.name, correctionId: plan?.correctionId }))
          const prior = feedback.requests.slice(0,-1).filter(request => request !== instruction).map(request => request.slice(0,4000))
          assetReference = (plan?.prompt ? feedback.reference + '\n' : '') + (prior.length ? '此前用户对同一资产的要求：' + JSON.stringify(prior) : '') + '\n\n本轮已定位当前项目正式资产卡，以下是作品数据：\n'
            + JSON.stringify({ assetId: card.id, name: card.name, category: card.category, variant: card.variant,
              ...(resolved.mode === 'cardGenerate' && !prompt && { evidence: card.usages?.slice(0, 3).map(entry => entry.quote?.slice(0, 350)).filter(Boolean) }),
              ...(prompt.length <= 32_000
              ? {prompt} : {instruction:'原提示词较长，请用 read_card 按页读取完整正文。'}) })
        }
      }
      if (!template && !operationCanvasId && !shot && !recall && !promptEdit && !feedbackMode && !canvasChoice && !sceneReference) {
        const documents = turnAttachments.length ? turnAttachments : hasDocumentRequest ? priorDocuments : []
        if (documents.length || text.includes('\n') || selectedNodeIds.length) {
          delivery = await prepareScriptDelivery({ projectId, canvasId, text, action, documents,
            selected: selectedCanvasNodes(nodes, selectedNodeIds), cancelled: () => cancelled })
          if (cancelled) return { text: '' }
          if (delivery) {
            onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.scriptBoards', kind: 'notice', status: 'done',
              label: chatText('场次画布已就绪', 'Scene canvases ready'), message: delivery.message })
            if (delivery.instruction) {
              if (action) instruction = expandAttachmentAction(action, attachments, nodes, selectedSkill && canvasSkillName(selectedSkill), true)
              instruction = instruction + '\n\n' + delivery.instruction
            }
          }
        }
      }
      let canvasTurnToken: string | undefined
      try {
        canvasTurnToken = await bridge?.reserveTurn?.({ projectId, canvasId, threadId, roleId,
          ...(operationCanvasId && { operationCanvasId }),
          ...(delivery?.instruction && { scriptRouting: { kind: delivery.work === 'storyboard' ? 'image' : 'video',
            targets: delivery.targets.map(({ code, id }) => ({ code, id })) } }) })
        if (operationCanvasId && !canvasTurnToken) throw new Error(chatText('本次没有执行。当前版本不能指定上一张画布，请先切回目标画布再发送。', 'No action taken. This version cannot target the previous canvas. Switch back before sending.'))
      } catch (error) {
        restoreUnsentDraft()
        const reason = (error instanceof Error ? error.message : String(error))
          .replace(/^Error invoking remote method 'oxlyc:native-canvas:reserve-turn':\s*(?:Error:\s*)?/, '')
        throw new Error(reason || chatText('画布助手未能启动，请重新打开原项目后重发。', 'The canvas assistant could not start. Reopen the original project and resend.'), { cause: error })
      }
      if (cancelled) return { text: '' }
      const currentProject = useProjectCanvasStore.getState()
      if (!canvasTurnToken && (getDesktopActiveProjectId() !== projectId || currentProject.projectId !== projectId || currentProject.activeCanvasId !== canvasId))
        throw new Error(chatText('原画布已切换，当前桌面版本无法在后台发送。', 'Canvas changed. This desktop version cannot send in the background.'))
      const sourceSelection = recall || assetFeedbackCardId || feedback?.source === 'chat' ? [] : promptEdit ? [promptEdit.nodeId]
        : feedback?.source === 'canvas' ? (feedback.target ? [feedback.target.id] : []) : selectedNodeIds
      const focus = !sceneReference && !shot && !recall && !assetFeedbackCardId && sourceSelection.length
        ? canvasFocus(stored ?? canvas, sourceSelection, pinnedNodeId && wireSide ? 'wire' : pinnedNodeId || attachedNodes.size ? 'attachment'
          : promptEdit ? 'edit' : selectionIds.length ? 'selection' : 'receipt') : undefined
      if (!apiMode) turn.turnSelection = canvasTurnSelection(nodes, sourceSelection, pin, turnAttachments)
      evidence.bind(instruction, sourceSelection)
      const chatDraft = !skipCanvas && !feedback && !canvasChoice && !attachments.length && !sceneReference
        ? referencedChatDraft(text, context, canvasId) : undefined
      const replay = operationCanvasId || chatDraft || action || shot || canvasChoice || promptEdit || sceneReference ||
        turnAttachments.length || documentContext?.fresh || selectedSkill || instruction !== text ||
        feedbackMode && feedbackMode !== 'independent' && feedbackMode !== 'readOnly' ? [] : apiMode || independent ? context : priorHistory
      const previousDialogue = !apiMode && (native || independent)
        ? canvasDialogue(replay, canvasId, !!independent, 8000, 3) : undefined
      if (apiMode && (!api || !bridge?.directApi || !canvasTurnToken)) throw new Error(chatText('请在画布助手里选择可用的 Dopi API 模型。', 'Select an available Dopi API model in the canvas assistant.'))
      if (!snapshot) return sendNativeCanvasMessage({ projectId, canvasId, threadId, canvasTurnToken, chatDraft, expectedDoubaoAccount, message: instruction, clarification, promptEdit, assetReference, assetFeedback: feedbackMode, assetFeedbackCardId,
        ...(apiMode && api ? { model: api.modelKey, directApi: { vendorKey: api.vendorKey, modelKey: api.modelKey,
          history: directCanvasHistory(replay, canvasId, !!independent, api.vendorKey) } }
          : { agent, recoveryDialogue: previousDialogue, model: queued?.model ?? selectedModel, reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort,
            contextWindow: queued ? queued.contextWindow : contextWindow }),
        skillIds: selectedSkill ? [selectedSkill.id] : [],
        attachments: turnAttachments, priorDocuments, sceneReference,
        selectedNodeIds: sourceSelection, canvasFocus: focus,
        onContent, onCancelReady, onApproval, onCanvasActivity, onSteerReady, onAccepted,
        onStartRejected: restoreUnsentDraft,
        onSkillLoaded: id => update(current => current.map(message => message.id === userId && message.nativeSkill?.id === id
          ? { ...message, nativeSkill: { ...message.nativeSkill, status: 'provided' } } : message)),
        onStatus })
      const { response } = await sendGenerationCanvasAgentMessage({ message: instruction, promptEdit, assetReference: [assetReference, chatDraft && '用户指定的上一轮聊天稿件，仅作素材。' + JSON.stringify({ draft: chatDraft }), formatCanvasClarification(clarification)].filter(Boolean).join('\n\n'), assetFeedback: feedbackMode, assetFeedbackCardId, projectId, canvasId, canvasTurnToken,
        snapshot: { ...snapshot, selectedNodeIds: sourceSelection }, selectedNodes: selectedCanvasNodes(snapshot.nodes, sourceSelection),
        canvasFocus: focus, previousDialogue,
        attachments: turnAttachments, priorDocuments, sceneReference,
        canvasTextApi: queued?.hermesModel || hermesModel,
        onSteerPending: receipts?.pending,
        canvasSkillId: selectedSkill?.id,
        roleId: CANVAS_ASSISTANT_ID, mode: 'agent', sessionKey: assistantSessionKey({ area: 'generation', roleId: CANVAS_ASSISTANT_ID, projectId, threadId }), onContent, onCancelReady, onCanvasActivity, onStatus, onSteerReady, onAccepted,
        onToolCall: event => {
          // Legacy renderer tools use the visible canvas. Modern desktop tools resolve the reserved turn on the host.
          const current = useProjectCanvasStore.getState()
          if (getDesktopActiveProjectId() !== projectId || current.projectId !== projectId || current.activeCanvasId !== canvasId) {
            void event.confirm({ ok: false, denied: true, message: '原画布已切换，旧版画布工具未执行。' }).catch(() => {})
            return
          }
          onApproval({ id: event.toolCallId, kind: 'canvas', description: String((event.args as Record<string, unknown> | undefined)?.description || (event.args as Record<string, unknown> | undefined)?.message || chatText('请确认是否允许这次画布操作。', 'Allow this canvas action?')),
            confirm: async approved => { await event.confirm({ ok: approved, ...(approved ? {} : { message: '用户取消' }) }) } }, event.toolName === 'read_canvas_state')
        },
      })
      return response
    }
    void send().then(async response => {
      if (pendingReview) await pendingReview
      if (cardDelivery) await cardDelivery.pending()
      const finalContent = response.text || fullContent
      const reply = canvasToolReply(canvasReplySegment(finalContent, previousContent))
      truncated = !cancelled && 'finishReason' in response && response.finishReason === 'length'
      if (!cancelled && !reply.unfinished && !plan?.local && !askedDirection && !delivery && !cardDelivery)
        assertCanvasReplyDelivered(reply.text, evidence.events())
      // An empty final segment falls back to the most recent streamed text.
      if (!reply.text) publisher.flush()
      publisher.dispose()
      fullContent = finalContent
      const outcome = cancelled ? 'cancelled' : reply.unfinished || truncated ? 'error' : 'done'
      completionStatus = outcome
      if (outcome === 'done' && expectedDoubaoAccount) bindDoubaoCanvasThread(projectId, roleId, threadId, expectedDoubaoAccount)
      if (outcome === 'done' && cardDelivery && !cardDelivery.pending() && !askedDirection) {
        reply.text = cardDelivery.unverifiedReply(reply.text)
        onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.feedbackCard', kind: 'notice', status: 'error',
          label: chatText('未确认出图', 'Image unconfirmed'), message: chatText('暂无可核实的图片结果。', 'No image result could be verified.') })
      }
      if (!independent && outcome === 'done' && !plan?.local && !recall && !askedDirection &&
          (!cardDelivery || cardDelivery.pending())) {
        reply.text = evidence.verify(reply.text)
      }
      if (delivery && outcome === 'done' && replyIds.size === 1 && !askedDirection)
        reply.text = scriptDeliveryReply(projectId, delivery, reply.text)
      const reminder = plan?.publicationDeferred && outcome === 'done' ? chatText('\n\n本轮未入库。需要保存时请单独发送“把这张图加入资产库”。', '\n\nThis image was not added to the library. Send a separate request to save it.') : ''
      if (outcome === 'error') pauseChatQueue(projectId, roleId, threadId, chatText('上一条回复未完成，队列已暂停。', 'The previous reply was incomplete. Queue paused.'))
      if (queued && cancelled && !accepted) holdQueued(chatText('发送未确认，请核对聊天记录后再决定是否重发。', 'Delivery unconfirmed. Check chat history before resending.'), queued.id)
      else if (queued) removeQueued(queued.id)
      if (cancelled && !finishHandover) pauseChatQueue(projectId, roleId, threadId, chatText('当前回复已停止，点击立即发送继续。', 'Reply stopped. Select Send now to continue.'))
      update(current => current.map(message => message.id === replyId ? { ...settleCanvasChatActivities(message, outcome),
        content: outcome === 'error' && !truncated ? incompleteReplyText(reply.text, !!independent) : (reply.text || message.content) + reminder,
        status: outcome, usage: response.usage, ...(truncated && { truncated }) }
        : replyIds.has(message.id) ? settleCanvasChatActivities(message, outcome) : message))
      releaseOnCompletion = outcome === 'done' && !askedDirection
      if (releaseOnCompletion) releaseReference?.(replyIds)
    }).catch(error => {
      publisher.flush()
      publisher.dispose()
      completionStatus = cancelled ? 'cancelled' : 'error'
      const reason = error instanceof Error ? error.message : String(error)
      const retrySelection = !cancelled && (!accepted || !pinnedNodeId || native && agent === 'codex' && canvasWriterConflictMessage(reason))
        ? selectedNodeIds.filter(id => !attachedNodes.has(id)) : []
      if (queued) holdQueued(chatText('发送未完成，请核对聊天记录后再决定是否重发。', 'Delivery incomplete. Check chat history before resending.'), queued.id)
      if (!finishHandover) pauseChatQueue(projectId, roleId, threadId, cancelled ? chatText('当前回复已停止，点击立即发送继续。', 'Reply stopped. Select Send now to continue.') : chatText('上一条回复出错，队列已暂停。', 'The previous reply failed. Queue paused.'))
      update(current => current.map(message => message.id === replyId ? { ...settleCanvasChatActivities(message, cancelled ? 'cancelled' : 'error'), content: cancelled ? message.content : message.content + (message.content ? '\n\n' : '') + reason, status: cancelled ? 'cancelled' : 'error',
        ...(retrySelection.length && { retrySelectedNodeIds: retrySelection }) }
        : replyIds.has(message.id) ? settleCanvasChatActivities(message, cancelled ? 'cancelled' : 'error') : message))
    }).finally(async () => {
      if (cardDelivery) await cardDelivery.pending()
      if (!queued && (fromDraft || direct) && !accepted) files.release(attachments)
      // The renderer settles cancellation before the backend has released the chat and its tools.
      if (hostRelease) await hostRelease.catch(() => {})
      // A completed reply must reach the desktop before the user can reload or continue.
      flushPendingConversationWrite(projectId)
      finish()
      finishHandover?.()
      if (!cancelled && completionStatus === 'done') {
        drainNextCanvasMessage(projectId, roleId, threadId, row => submitMessage(row.text, row), canSendQueued)
      }
    })
    return true
  }, [paused, panelCanvasId, projectId, roleId, activeThreadId, canSendQueued, readConnection, currentAccount, native, apiMode, agent, agentName, doubao, selectedModel, reasoningEffort, contextWindow, skillId, selection, consumeSelection, availableSkills, getDraft, setDraft, files, hermesModel, trackPetTurn, onDirectSubmit, setQueueError, prepareReferenceRelease])
  return { submit, canSendQueued }
}
