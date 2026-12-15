import { CanvasClientSetupActions } from '../../settings/CanvasClientSetupActions'
import { useCanvasClientSetup } from '../../settings/useCanvasClientSetup'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { createStore } from 'zustand/vanilla'
import { OxlycAILabel, WorkbenchButton } from '../../../design'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { sendGenerationCanvasAgentMessage } from '../agent/generationCanvasAgentClient'
import { createCanvasReplyPublisher } from '../agent/canvasReplyPublisher'
import { sendNativeCanvasMessage, verifyDoubaoCanvasChatAccount } from '../agent/nativeCanvasClient'
import { nativeCanvasStatusLabel } from '../agent/nativeCanvasStatus'
import { nativeCanvasAgentNames } from '../agent/nativeCanvasAgents'
import { nativeCanvasReasoning } from '../agent/nativeCanvasReasoning'
import { useCanvasAssistantPreferences, useNextMessageSkill } from '../agent/canvasAssistantPreferences'
import { getCanvasAssistantConnection, startCanvasAssistantTurn, updateCanvasAssistantTurn, useCanvasAssistantTurn, type CanvasAssistantTurn } from '../agent/canvasAssistantTurn'
import { assistantSessionKey } from '../../ai/assistantRoles'
import { alignDoubaoCanvasAccount, bindDoubaoCanvasThread, getActiveConversationId, getCanvasAssistantRole, getConversationsRevision, startNewConversation, switchCanvasAssistantRole,
  updateRoleConversationMessages, isProjectConversationReady, subscribeConversations, flushPendingConversationWrite } from '../../ai/conversationPersistence'
import { listThreads, type ConversationThread } from '../../ai/conversationThreads'
import { UserMessageBubble } from '../../ai/AssistantMessageView'
import { TextSelectionCopyMenu } from '../../common/TextSelectionCopyMenu'
import { canvasReplySegment } from '../agent/canvasReplySegment'
import { latestCanvasWriterFailure } from '../agent/canvasWriterRetry'
import { canvasWriterConflictMessage } from '../agent/canvasWriterConflictMessage'
import { canvasToolReply, incompleteCanvasReply } from '../agent/canvasToolReply'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { CanvasChatActivity, CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { wardrobeEditPrompt } from '../../../../electron/shared/drama/wardrobeEdit'
import { canvasAssetFeedback, fallbackDirectionQuestion } from '../agent/assetFeedback'
import { feedbackCardCandidates, resolveFeedbackCards } from '../agent/assetFeedbackCards'
import { applyCanvasChatActivity, canvasChoicePrompt, canvasClarificationHistory, selectedCanvasChoice, settleCanvasChatActivities } from '../agent/canvasChatMessages'
import { formatCanvasClarification } from '../../../../electron/shared/canvasChat'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'
import { CanvasAssistantProductionStatus } from '../../production/CanvasAssistantProductionStatus'
import { useChatAutoScroll } from '../../ai/useChatAutoScroll'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { CanvasDraftComposer } from './CanvasAssistantComposer'
import { isShotBlockingDraftRequest } from './shotBlockingDraft'
import { ShotBlockingQuestion } from './ShotBlockingQuestion'
import type { ImageModel } from './shotModelCatalog'
import { pendingShotModelQuestion } from '../agent/pendingShotModelQuestion'
import { canvasReplyChoices } from '../agent/canvasReplyChoices'
import { parseShotBlockingModelChoice, setShotBlockingModelChoice } from '../../../../electron/shared/shotBlockingModelChoice'
import { CanvasAssistantHeader } from './CanvasAssistantHeader'
import { useCanvasPetEnabled } from './pet/petPreference'
import { PetGreeting, PetPortrait } from './pet/PetGreeting'
import { petChatCopy, usePetComposerFocus, usePetDraftNode, type PetConversation } from './pet/petChat'
import { PetDialog, PetDialogTitle, PetOrb, PetQuestion } from './pet/PetDialog'
import { PetPendingChoice, PetReply } from './pet/PetReply'
import { petQuestions, usePetDelivery, type PetWorkCue, type PetWorkPhase } from './pet/petWork'
import { petNodeSelection } from './pet/petNodeReference'
import { CanvasConnectionSettings } from './CanvasConnectionSettings'
import { NativeCanvasControls } from './NativeCanvasControls'
import { HermesCanvasControls } from './HermesCanvasControls'
import { useHermesCanvasModel } from './useHermesCanvasModel'
import { useNativeCanvasOptions } from './useNativeCanvasOptions'
import { canvasSkillName, messageWritingSkill } from '../agent/messageWritingSkill'
import { useDoubaoCanvasAccountSwitch } from './useDoubaoCanvasAccountSwitch'
import { useNativeCanvasAttachments } from './useNativeCanvasAttachments'
import { priorCanvasDocuments, sanitizeCanvasAttachments } from '../../../../electron/shared/canvasAttachments'
import { createCanvasQueueActions, lastQuestionTime, pauseChatQueue, useCanvasAssistantQueue } from './useCanvasAssistantQueue'
import { drainNextCanvasMessage } from '../agent/drainNextCanvasMessage'
import { CanvasAssistantQueue } from './CanvasAssistantQueue'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { LEGACY_NATIVE_CANVAS_SKILL_IDS, type NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import { FIXATION_PLANNING_EVENT, buildFixationPlanningMessage, type FixationPlanningRequest } from '../agent/fixationLauncher'
import { useBlockingAssistantTask, canRequestShot, type BlockingAssistantTask } from '../../dramaAssets/blockingAssistantTask'
import { BlockingAssistantTaskCard } from './BlockingAssistantTaskCard'
import { useDramaAnalysisContinuation } from '../agent/dramaAnalysisContinuation'
import { dramaContinuationContext } from '../agent/dramaContinuationContext'
import '../styles/canvasAssistant.css'

type Approval = { id: string; kind: 'command' | 'file' | 'canvas'; description: string; confirm: (approved: boolean) => Promise<void> }

// Historical messages keep stable handlers, but clicks must use the latest committed conversation and model.
function useReplyAction<Args extends string[]>(action: (...args: Args) => void) {
  const current = React.useRef(action)
  React.useLayoutEffect(() => { current.current = action }, [action])
  return React.useCallback((...args: Args) => current.current(...args), [])
}

export default function CanvasAssistantPanel({ onCollapsedChange, petFocus, petChat, petActor, onPetOpen, onPetWork }: {
  onCollapsedChange?: (value: boolean) => void
  petFocus?: React.MutableRefObject<boolean>
  petChat?: PetConversation
  petActor?: HTMLButtonElement | null
  onPetOpen?: (actor: HTMLButtonElement) => void
  onPetWork?: (phase: PetWorkPhase, cue?: PetWorkCue) => void
}): JSX.Element | null {
  const { i18n } = useTranslation()
  const pet = useCanvasPetEnabled() ? petChatCopy(i18n.language) : null
  const projectId = getDesktopActiveProjectId() || ''
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId) || ''
  const resetting = useProjectTaskHistoryState(state => state.resettingProjectId === projectId)
  React.useSyncExternalStore(subscribeConversations, getConversationsRevision)
  const conversationsReady = isProjectConversationReady(projectId)
  const { preferences, updatePreferences, scopeKey } = useCanvasAssistantPreferences(projectId, canvasId)
  const native = preferences.mode === 'native'
  const agent = preferences.agent
  const agentName = nativeCanvasAgentNames[agent]
  const roleId = native ? canvasNativeAssistantRoleId(canvasId, agent) : CANVAS_ASSISTANT_ID
  const roleReady = getCanvasAssistantRole() === roleId
  const activeThreadId = getActiveConversationId('generation') || ''
  const blockingTask = useBlockingAssistantTask(({ pending }) => pending?.projectId === projectId && (!pending.shot || pending.shot.canvasId === canvasId) ? pending : null)
  const continuation = useDramaAnalysisContinuation(state =>
    state.pending?.projectId === projectId && state.pending.canvasId === canvasId ? state.pending : undefined)
  const [pendingAppend, setPendingAppend] = React.useState<{ scope: string; prompt: string }>()
  const messages = useGenerationCanvasStore(state => state.generationAiMessages)
  const setHermesDraft = useGenerationCanvasStore(state => state.setGenerationAiDraft)
  const hermesDrafts = React.useRef(new Map<string, string>())
  const hermesDraftOwner = React.useRef<{key:string;thread:string;text:string;project:string}>()
  const hermesDraftKey = JSON.stringify([projectId,canvasId,activeThreadId])
  const hermesThreadKey = JSON.stringify([projectId,activeThreadId])
  React.useLayoutEffect(() => {
    const prior=hermesDraftOwner.current
    if (native || !conversationsReady || !roleReady || !activeThreadId || prior?.key===hermesDraftKey) return
    let current=useGenerationCanvasStore.getState().generationAiDraft
    if (prior) {
      const local=isShotBlockingDraftRequest(prior.text) || Object.keys(parseShotBlockingModelChoice(prior.text)).length>0
      hermesDrafts.current.delete(prior.key)
      hermesDrafts.current.set(local ? prior.key : prior.thread,prior.text)
      // Ordinary Hermes drafts follow their original thread; only a shot request is specific to a canvas.
      current=hermesDrafts.current.get(hermesDraftKey) ?? hermesDrafts.current.get(hermesThreadKey) ?? (prior.project!==projectId ? current : '')
      setHermesDraft(current)
    }
    hermesDraftOwner.current={key:hermesDraftKey,thread:hermesThreadKey,text:current,project:projectId}
  }, [native, conversationsReady, roleReady, activeThreadId, projectId, hermesThreadKey, hermesDraftKey, setHermesDraft])
  // The panel only needs to know whether to keep the dock open. The composer subscribes to the text.
  const [nativeDrafts] = React.useState(() => createStore<Record<string, string>>(() => ({})))
  const nativeDraftKey = JSON.stringify([scopeKey, agent, activeThreadId])
  const subscribeDraft = native ? nativeDrafts.subscribe : useGenerationCanvasStore.subscribe
  const getDraft = React.useCallback(() => native ? nativeDrafts.getState()[nativeDraftKey] || ''
    : useGenerationCanvasStore.getState().generationAiDraft, [native, nativeDrafts, nativeDraftKey])
  const hasDraft = React.useSyncExternalStore(subscribeDraft, () => !!getDraft().trim())
  const setDraft = React.useCallback((value: string) => {
    if (native) nativeDrafts.setState({ [nativeDraftKey]: value })
    else {
      if (hermesDraftOwner.current?.key===hermesDraftKey) hermesDraftOwner.current.text=value
      setHermesDraft(value)
    }
  }, [native, nativeDrafts, nativeDraftKey, hermesDraftKey, setHermesDraft])
  const dockClosed = useGenerationCanvasStore(state => state.generationAiCollapsed)
  const floating = dockClosed ? petChat : undefined
  const collapsed = dockClosed && !floating
  const setCollapsed = useGenerationCanvasStore(state => state.setGenerationAiCollapsed)
  const connection = useCanvasAssistantTurn(state => getCanvasAssistantConnection(projectId, roleId, activeThreadId, state))
  const readConnection = React.useCallback(() => getCanvasAssistantConnection(projectId, roleId, activeThreadId), [projectId, roleId, activeThreadId])
  const [skillNotice, setSkillNotice] = React.useState({ scopeKey: '', text: '' })
  const [queueError, setQueueError] = React.useState('')
  const mounted = React.useRef(true)
  const owner = scopeKey + ':' + roleId
  const skillScopeKey = JSON.stringify([owner, activeThreadId])
  usePetDraftNode(petChat, skillScopeKey, roleReady && conversationsReady && !!activeThreadId, hasDraft)
  const files = useNativeCanvasAttachments(roleReady, skillScopeKey, projectId, canvasId)
  const queue = useCanvasAssistantQueue(projectId, canvasId, roleId, activeThreadId)
  const { scope: queueScope } = queue
  const busy = !!connection.turn && connection.turn.scope === queueScope
  const runtimeStatus = busy ? connection.status : ''
  const canSteer = busy && !!connection.steer
  const background = !busy ? connection.turn : null
  const runningScene = useProjectCanvasStore(state => background && state.canvases.find(c => c.id === background.canvasId)?.name)
  // Hermes has a shared project history. A question in another scene's live turn
  // must not be answered with the visible scene as its tool target.
  const backgroundThread = !!background
  const { selection, skillId, selectSkill, consumeSelection } = useNextMessageSkill(skillScopeKey)
  const [preview, setPreview] = React.useState<ConversationThread | null>(null)
  React.useLayoutEffect(() => { if (blockingTask) setPreview(null) }, [blockingTask])
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const composerRef = React.useRef<HTMLFormElement>(null)
  const visibleMessages = React.useMemo(() => preview?.messages || (roleReady ? messages : []), [preview, roleReady, messages])
  const shotRequest = React.useMemo(() => !preview && roleReady && activeThreadId && !backgroundThread
    ? pendingShotModelQuestion(messages, canvasId, native, projectId) : undefined,
  [messages, canvasId, native, projectId, preview, roleReady, activeThreadId, backgroundThread])
  const queuedShotChoice = !!shotRequest && queue.rows.some(row => parseShotBlockingModelChoice(row.text)[shotRequest.spec.phase])
  const messagesById = React.useMemo(() => new Map(visibleMessages.map(message => [message.id, message])), [visibleMessages])
  function choiceForUser(message: WorkbenchAiMessage, index: number) {
    if (message.role !== 'user' || message.attachments?.length || message.nativeSkill) return
    const source = message.canvasChoice ? messagesById.get(message.canvasChoice.messageId) : visibleMessages[index - 1]
    return selectedCanvasChoice(source, message.content, message.canvasChoice)
  }
  const options = useNativeCanvasOptions(native, agent, !!connection.turn, collapsed)
  const doubao = native && agent === 'doubao'
  const activeDoubaoThread = doubao && roleReady && projectId && activeThreadId
    ? listThreads(projectId, 'generation', Date.now(), roleId).find(thread => thread.id === activeThreadId) : undefined
  const accountSwitch = useDoubaoCanvasAccountSwitch({
    enabled: doubao && roleReady && conversationsReady && !resetting && !!projectId && !!canvasId,
    scope: scopeKey,
    busy: !!connection.turn,
    queueId: !preview && queue.rows[0]?.state === 'queued' && !queue.rows[0].attachmentError ? queue.rows[0].id : undefined,
    threadAccount: activeDoubaoThread?.doubaoAccountKey,
    refresh: options.refresh,
    restoreChats: async (account, stillCurrent) => {
      const unknown = listThreads(projectId, 'generation', Date.now(), roleId).filter(thread =>
        !thread.doubaoAccountKey && (thread.messages.length || thread.canvasQueue?.length))
      for (const thread of unknown) {
        const verified = await verifyDoubaoCanvasChatAccount(projectId, canvasId, thread.id, account).catch(() => false)
        if (!stillCurrent() || getDesktopActiveProjectId() !== projectId || useProjectCanvasStore.getState().activeCanvasId !== canvasId) return
        if (verified) bindDoubaoCanvasThread(projectId, roleId, thread.id, account)
      }
    },
    onVerified: account => {
      const project = useProjectCanvasStore.getState()
      if (getDesktopActiveProjectId() !== projectId || project.projectId !== projectId || project.activeCanvasId !== canvasId ||
          getCanvasAssistantRole() !== roleId || !alignDoubaoCanvasAccount(projectId, roleId, account)) return false
      setPreview(null)
      return true
    },
  })
  const { account: doubaoAccount, checking: switchingDoubaoAccount, currentAccount, refresh: refreshAccount } = accountSwitch
  const wasCollapsed = React.useRef(collapsed)
  React.useLayoutEffect(() => {
    if (wasCollapsed.current && !collapsed && doubao) refreshAccount()
    wasCollapsed.current = collapsed
  }, [collapsed, doubao, refreshAccount])
  const refreshModels = () => {
    if (doubao) refreshAccount()
    else if (!readConnection().turn) void options.refresh()
  }
  const clientSetup = useCanvasClientSetup(native, client => {
    if (client === agent) refreshModels()
  })
  const zcodeSetup = agent === 'zcode' ? clientSetup.clients.zcode : undefined
  const showZCodeSetup = agent === 'zcode' && !options.runtime?.installed && (
    zcodeSetup?.progress || zcodeSetup?.error || clientSetup.errors.zcode?.action === 'setup' || (zcodeSetup?.installed && options.refreshing))
  const hermesOptions = useHermesCanvasModel(!native, preferences.hermesModel, !collapsed && !connection.turn)
  const selectedModel = preferences.modelsByAgent[agent] || options.runtime?.models.find(model => model.isDefault && !model.unavailableReason)?.id || options.runtime?.models.find(model => !model.unavailableReason)?.id || ''
  const selectedModelInfo = options.runtime?.models.find(model => model.id === selectedModel)
  const reasoningEffort = nativeCanvasReasoning(selectedModelInfo, preferences.effortsByAgent[agent]?.[selectedModel]).value
  const invalidEffort = !!selectedModelInfo && !!reasoningEffort && !selectedModelInfo.reasoningEfforts?.includes(reasoningEffort)
  const contextWindow = preferences.contextsByAgent[agent]?.[selectedModel]
  const invalidContext = !!selectedModelInfo && contextWindow !== undefined && !selectedModelInfo.contextWindow?.options.includes(contextWindow)
  const modelAvailable = !!selectedModelInfo && !selectedModelInfo.unavailableReason && !options.runtime?.previousModelsOnly
  const missingSkills = !!skillId && !options.skills.some(skill => skill.id === skillId)
  const nativeReady = !!options.runtime?.installed && options.runtime.loggedIn && modelAvailable && !invalidEffort && !invalidContext && !missingSkills && !options.loading && !options.importing && !options.deleting
  const inputDisabled = resetting || !conversationsReady || !projectId || !canvasId || !roleReady
  let lastUserIndex = visibleMessages.length - 1
  while (lastUserIndex >= 0 && visibleMessages[lastUserIndex].role !== 'user') lastUserIndex--
  const petReady = !!pet && !inputDisabled && !!activeThreadId && !backgroundThread && !preview &&
    (!doubao || (!!doubaoAccount && !switchingDoubaoAccount && activeDoubaoThread?.doubaoAccountKey === doubaoAccount))
  const questions = petReady ? petQuestions(visibleMessages, lastUserIndex, canvasId, native || busy) : []
  const choiceIds = questions.map(({ message, question }) => [message.id, question.id])
  if (petReady && shotRequest && !queuedShotChoice) choiceIds.push([shotRequest.messageId, shotRequest.question.id])
  const choiceKey = choiceIds.length ? JSON.stringify(choiceIds) : undefined
  const tail = visibleMessages.at(-1)
  const delivery = usePetDelivery({
    enabled: petReady, scope: queueScope, busy, collapsed, onWork: onPetWork,
    last: tail?.role === 'assistant' ? tail : undefined,
    choiceKey,
  })
  const trackPetTurn = delivery.track
  usePetComposerFocus(petFocus, composerRef, !!pet && !collapsed && !preview, inputDisabled)
  React.useLayoutEffect(() => {
    if (!continuation || inputDisabled || !activeThreadId || (doubao && switchingDoubaoAccount)) return
    if (useDramaAnalysisContinuation.getState().pending !== continuation) return
    useDramaAnalysisContinuation.setState({ pending: undefined })
    setPreview(null)
    const current = getDraft()
    const alreadyAdded = current.trim() === continuation.prompt.trim() || current.trimEnd().endsWith('\n\n' + continuation.prompt.trim())
    if (!alreadyAdded && (current.trim() || files.attachments.length || skillId)) {
      setPendingAppend({ scope: skillScopeKey, prompt: continuation.prompt })
    } else {
      setPendingAppend(undefined)
      if (!alreadyAdded) setDraft(continuation.prompt)
    }
    requestAnimationFrame(() => {
      if (getActiveConversationId('generation') === activeThreadId) composerRef.current?.querySelector('textarea')?.focus()
    })
  }, [continuation, inputDisabled, activeThreadId, doubao, switchingDoubaoAccount, getDraft, setDraft, skillScopeKey, files.attachments.length, skillId])
  const paused = inputDisabled || (native ? !nativeReady : !hermesOptions.ready || missingSkills || options.importing || !!options.deleting) ||
    (doubao && (!doubaoAccount || switchingDoubaoAccount))
  const nativeStatus = runtimeStatus || (agent === 'doubao' && clientSetup.connectingDoubao ? '正在连接豆包…'
    : !options.runtime ? `本机 ${agentName} 尚未就绪` : !options.runtime.installed ? `未检测到本机 ${agentName}`
    : !options.runtime.loggedIn ? agent === 'doubao' ? '豆包本机连接尚未就绪'
      : agent === 'zcode' ? '请在 ZCode 设置中添加可用的 API 模型，再验证连接。' : `请先登录本机 ${agentName}`
    : !modelAvailable ? options.unavailableStatus || '请选择可用模型' : `本机 ${agentName} 已连接`)
  const nativeError = options.error || options.runtime?.message || selectedModelInfo?.unavailableReason
    || (invalidEffort ? '之前选择的推理档位已不可用，请重新选择或重置；不会自动换档。' : '')
    || (invalidContext ? '之前选择的上下文档位已不可用，请在模型设置中重新选择或恢复自动。' : '')
    || (missingSkills ? '有已选择的 Skill 不可用，请移除后重选。' : '')

  const { showScrollToBottom, scrollToBottom } = useChatAutoScroll({ scrollRef, messages: visibleMessages,
    contextKey: JSON.stringify([owner, activeThreadId, preview?.id, floating && choiceKey]), disabled: collapsed })
  React.useEffect(() => { onCollapsedChange?.(dockClosed) }, [dockClosed, onCollapsedChange])
  const reactToChat = floating?.react
  const lastStatus = visibleMessages.at(-1)?.status
  React.useLayoutEffect(() => {
    reactToChat?.(busy ? 'thinking' : hasDraft ? 'writing' : lastStatus === 'error' ? 'puzzled' : lastStatus === 'done' ? 'happy' : 'listening')
  }, [reactToChat, busy, hasDraft, lastStatus])
  const floatingActor = floating?.actor
  React.useLayoutEffect(() => { if (floatingActor) setPreview(null) }, [floatingActor])
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  React.useLayoutEffect(() => {
    setPreview(null)
    if (projectId && canvasId && conversationsReady) switchCanvasAssistantRole(roleId)
  }, [projectId, canvasId, roleId, conversationsReady])
  React.useLayoutEffect(() => { setQueueError('') }, [queueScope])

  const panelCanvasId = canvasId
  const canSendQueued = React.useCallback((row: CanvasQueuedMessage) => {
    const project = useProjectCanvasStore.getState()
    const thread = listThreads(projectId, 'generation', Date.now(), roleId).find(item => item.id === activeThreadId)
    const askedAt = lastQuestionTime(thread?.messages.at(-1), row.canvasId)
    if (askedAt !== undefined && row.createdAt < askedAt && !row.canvasChoice) return false
    if (doubao) {
      const account = currentAccount(row.id)
      if (!account || thread?.doubaoAccountKey !== account) return false
    }
    return !!activeThreadId && getDesktopActiveProjectId() === projectId && project.projectId === projectId &&
      isProjectConversationReady(projectId) && useProjectTaskHistoryState.getState().resettingProjectId !== projectId &&
      !getCanvasAssistantConnection(projectId, roleId, activeThreadId).turn && !row.attachmentError &&
      (project.activeCanvasId === row.canvasId || !!getDesktopBridge()?.nativeCanvas?.reserveTurn && project.canvases.some(c => c.id === row.canvasId)) &&
      (!native || roleId === canvasNativeAssistantRoleId(row.canvasId, agent))
  }, [projectId, roleId, activeThreadId, native, agent, doubao, currentAccount])
  const submit = React.useCallback(function submitMessage(request: string | BlockingAssistantTask, queued?: CanvasQueuedMessage, fromDraft = true, retry?: WorkbenchAiMessage,
    canvasChoice: CanvasChoiceReply | undefined = retry?.canvasChoice ?? queued?.canvasChoice,
    draftTarget?: Pick<CanvasQueuedMessage, 'pinnedNodeId' | 'selectedNodeIds'>): boolean {
    const pinnedNodeId = queued?.pinnedNodeId ?? draftTarget?.pinnedNodeId
    const { text: body, shot } = typeof request === 'string' ? { text: request, shot: retry?.blockingShotTarget } : request
    const canvasId = queued?.canvasId ?? panelCanvasId
    if (readConnection().turn || (queued ? !canSendQueued(queued) : paused || (fromDraft && files.blocked))) return false
    const origin = useProjectCanvasStore.getState()
    const visible = getCanvasAssistantRole() === roleId && getActiveConversationId('generation') === activeThreadId && origin.activeCanvasId === canvasId
    if (!queued && (getDesktopActiveProjectId() !== projectId || origin.projectId !== projectId || !visible)) return false
    const thread = listThreads(projectId, 'generation', Date.now(), roleId).find(thread => thread.id === activeThreadId)
    if (!thread || !activeThreadId) return false
    const expectedDoubaoAccount = doubao ? currentAccount(queued?.id) : undefined
    if (doubao && (!expectedDoubaoAccount ||
        (thread.doubaoAccountKey && thread.doubaoAccountKey !== expectedDoubaoAccount))) return false
    const { hold: holdQueued, remove: removeQueued } = createCanvasQueueActions(projectId, canvasId, roleId, activeThreadId)
    let attachments: ReturnType<typeof sanitizeCanvasAttachments> = []
    try {
      if (retry?.nativeSkill && !options.skills.some(skill => skill.id === retry.nativeSkill!.id)) throw new Error('原消息使用的 Skill 当前不可用，请重新选择后发送。')
      attachments = sanitizeCanvasAttachments(queued ? queued.attachments : retry ? retry.attachments : fromDraft ? files.snapshot() : [])
      if (attachments.some(item => item.source && (item.source.projectId !== projectId || item.source.canvasId !== canvasId))) throw new Error('节点附件不属于当前画布，请重新添加。')
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (mounted.current && visible) setQueueError(reason)
      if (queued) { holdQueued(reason, queued.id); return true }
      return false
    }
    if (!body.trim() && !attachments.length) return false
    const text = body.trim() ? body : '请查看这些附件。'
    const threadId = activeThreadId
    const canvas = useGenerationCanvasStore.getState()
    if (shot && !canRequestShot(shot, canvasId, canvas.nodes)) {
      setQueueError('请回到原画布，确认目标视频节点已解锁并保留镜头内容。')
      return false
    }
    const visibleCanvas = origin.activeCanvasId === canvasId
    const stored = visibleCanvas ? undefined : origin.canvases.find(c => c.id === canvasId)?.snapshot
    if (!visibleCanvas && !stored) return false
    const history = queued ? thread.messages : canvas.generationAiMessages
    const userMessageIndex = retry ? history.findIndex(message => message.id === retry.id) : history.length
    if (userMessageIndex < 0) return false
    const failedReply = native && agent === 'codex' && retry ? latestCanvasWriterFailure(history, retry.id) : undefined
    const attachedNodes = new Set(attachments.flatMap(item => item.source ? [item.source.nodeId] : []))
    if (pinnedNodeId && !(stored ?? canvas).nodes.some(node => node.id === pinnedNodeId)) {
      const reason = '引用的节点已经移除，请重新选择。'
      if (queued) holdQueued(reason, queued.id)
      else setQueueError(reason)
      return !!queued
    }
    const selectionIds = shot ? [shot.nodeId] : pinnedNodeId ? [pinnedNodeId] : queued ? queued.selectedNodeIds ?? []
      : retry ? failedReply?.retrySelectedNodeIds ?? [] : draftTarget?.selectedNodeIds ?? canvas.selectedNodeIds
    const selectedNodeIds = [...new Set([...selectionIds, ...attachedNodes])]
    const priorDocuments = shot || doubao && !thread.doubaoAccountKey ? []
      : priorCanvasDocuments(history.slice(0, userMessageIndex), attachments, projectId, canvasId)
    const lastReply = history[userMessageIndex - 1]
    const lastQuestion = lastReply?.role === 'assistant' ? lastReply.canvasActivity?.filter(activity => activity.question).at(-1)?.question : undefined
    const selectedSkill = queued ? queued.nativeSkill : retry ? retry.nativeSkill : fromDraft ? messageWritingSkill(text, options.skills, skillId, history) : undefined
    const feedback = shot ? undefined : canvasAssetFeedback(text, stored?.nodes ?? canvas.nodes, selectedNodeIds, canvasId, pinnedNodeId ? undefined : lastQuestion,
      pinnedNodeId || attachments.length || selectedSkill ? [] : history.slice(0, userMessageIndex), canvasChoice)
    let askedDirection = false
    let haveSource = false
    const snapshot = native ? null : { ...(stored ?? canvas.readDocumentSnapshot()), selectedNodeIds }
    const userId = failedReply && retry ? retry.id : queued && !history.some(message => message.id === queued.id) ? queued.id : crypto.randomUUID()
    let replyId: string = failedReply?.id ?? crypto.randomUUID(), fullContent = '', previousContent = ''
    let completionStatus: 'pending' | 'done' | 'error' | 'cancelled' = 'pending'
    const replyIds = new Set<string>([replyId])
    const skillSnapshot = selection
    const update = (updater: Parameters<typeof updateRoleConversationMessages>[3]) => updateRoleConversationMessages('generation', roleId, threadId, updater, projectId)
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
    const turn = { projectId, canvasId, roleId, threadId, scope: JSON.stringify([projectId, canvasId, roleId, threadId]), assetFeedback: feedback?.mode, model: queued?.model ?? selectedModel, reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort,
      assetCard: undefined as CanvasAssistantTurn['assetCard'], contextWindow: queued ? queued.contextWindow : contextWindow,
      hermesModel: queued?.hermesModel || hermesOptions.choice,
      flushReply: publisher.flush,
      assetFeedbackNodeId: feedback?.target?.id,
      async stopForScopeChange() {
        if (cancelled || !cancelProvider) throw new Error('当前回复状态已变化，请重新发送')
        const finished = new Promise<void>(resolve => { finishHandover = resolve })
        turn.cancel(undefined, true)
        await finished
        await hostRelease
        if (!continueHandover) throw new Error('已停止自动续发，消息仍保留在队列')
      },
      cancel(reason?: string, waitForRelease = false) {
        if (cancelled) { if (!waitForRelease) continueHandover = false; return }
        publisher.flush()
        publisher.dispose()
        cancelled = true
        if (reason) update(current => current.map(message => message.id === replyId
          ? applyCanvasChatActivity(message, { id: 'stop-' + replyId, kind: 'notice', toolName: 'canvas.turn',
            label: '停止原因', message: reason, status: 'cancelled' }, { projectId, canvasId }) : message))
        updateCanvasAssistantTurn(turn, { status: '正在停止…', steer: null })
        if (waitForRelease) hostRelease = Promise.resolve(cancelProvider?.(true))
        else void cancelProvider?.()
      }, prepareFollowup(row: CanvasQueuedMessage) {
      publisher.flush()
      const originalId = replyId, boundaryPrefix = fullContent, original = canvasToolReply(canvasReplySegment(fullContent, previousContent))
      return () => {
        publisher.flush()
        const nextReplyId = crypto.randomUUID()
        const followupId = thread.messages.some(message => message.id === row.id) ? crypto.randomUUID() : row.id
        update(current => current.flatMap(message => message.id !== originalId ? [message] : [
          { ...message, content: [original.text, original.unfinished && incompleteCanvasReply].filter(Boolean).join('\n\n'), status: original.unfinished ? 'error' as const : 'done' as const,
            // Completion can add the original fallback question before the provider acknowledges the clarification.
            canvasActivity: message.canvasActivity?.filter(activity => activity.toolName !== 'canvas.feedback') },
          { id: followupId, role: 'user' as const, content: row.text, createdAt: Date.now(), ...(row.canvasChoice && { canvasChoice: row.canvasChoice }) },
          { id: nextReplyId, role: 'assistant' as const, content: canvasToolReply(canvasReplySegment(fullContent, boundaryPrefix), true).text, status: completionStatus, createdAt: Date.now() },
        ]))
        replyId = nextReplyId; previousContent = boundaryPrefix; replyIds.add(nextReplyId)
        if (visible) trackPetTurn(turn.scope, nextReplyId)
      }
    } }
    const finish = startCanvasAssistantTurn(turn, native ? `正在连接 ${agentName}…` : '')
    if (!finish) return false
    if (visible) trackPetTurn(turn.scope, replyId)
    if (expectedDoubaoAccount && !thread.doubaoAccountKey && !thread.messages.length && !thread.canvasQueue?.length) {
      bindDoubaoCanvasThread(projectId, roleId, threadId, expectedDoubaoAccount)
    }
    if (!queued && fromDraft) { files.reserve(attachments); setDraft('') }
    if (!queued) setPreview(null)
    const pendingReply: WorkbenchAiMessage = { id: replyId, role: 'assistant', content: '', status: 'pending', createdAt: failedReply?.createdAt ?? Date.now() }
    update(current => failedReply ? current.map(message => message.id === replyId ? pendingReply : message) : [...current, { id: userId, role: 'user', content: text, createdAt: Date.now(),
      ...(canvasChoice && { canvasChoice }), ...(shot && { blockingShotTarget: shot }),
      ...(attachments.length ? { attachments: attachments.map(item => ({ ...item, sizeBytes: item.sizeBytes || 0, status: 'ready' as const })) } : {}),
      ...(selectedSkill ? { nativeSkill: { id: selectedSkill.id, name: canvasSkillName(selectedSkill) } } : {}) }, pendingReply])
    const onSteerReady = (steer: NativeCanvasSteer | null, steerMode?: 'interrupt') => {
      if (!cancelled) updateCanvasAssistantTurn(turn, { steer, steerMode })
    }
    const onAccepted = () => {
      accepted = true
      if (queued) removeQueued(queued.id)
      else if (failedReply && thread.canvasQueue?.some(row => row.id === userId && row.canvasId === canvasId)) removeQueued(userId)
      else if (fromDraft) { consumeSelection(skillSnapshot); files.consume(attachments) }
    }
    const onContent = (_delta: string, content: string) => {
      if (cancelled) return
      fullContent = content
      publisher.schedule()
    }
    const onCanvasActivity = (activity: CanvasChatActivity) => {
      if (cancelled) return
      publisher.flush()
      if (activity.question && activity.kind === 'question') {
        askedDirection = true
        activity = { ...activity, finishedAt: activity.finishedAt ?? Date.now(), question: { ...activity.question, originCanvasId: canvasId,
          ...(feedback && activity.toolName === 'oxlyc_ask_user' && { directionCanvasId: canvasId,
            directionNodeId: activity.question.directionNodeId || feedback.target?.id }) } }
      }
      if (activity.toolName === 'oxlyc_install_canvas_skill' && activity.status === 'done') window.dispatchEvent(new Event('oxlyc-canvas-skills-changed'))
      if (activity.cardPromptSaved) void import('../../dramaAssets/librarySession').then(({ getLibrarySession }) => getLibrarySession(projectId).load())
      update(current => {
        const target = current.find(message => replyIds.has(message.id) && message.canvasActivity?.some(item => item.id === activity.id))?.id || replyId
        return current.map(message => message.id === target ? applyCanvasChatActivity(message, activity, { projectId, canvasId }) : message)
      })
    }
    const onStatus = (label: string) => { if (!cancelled) updateCanvasAssistantTurn(turn, { status: nativeCanvasStatusLabel(label) }) }
    const onCancelReady = (cancel: (waitForRelease?: boolean) => void | Promise<void>) => {
      cancelProvider = cancel
      if (cancelled) cancel()
    }
    const onApproval = (event: Approval, legacyRead = false) => {
      // Compatibility for an already-connected native runtime. New host turns authorize centrally.
      const approved = !cancelled && readConnection().turn === turn && (legacyRead || !turn.assetFeedback && !askedDirection)
      void event.confirm(approved).catch(error => {
        if (!approved || cancelled) return
        turn.cancel('执行授权未送达：' + (error instanceof Error ? error.message : String(error)))
      })
    }
    const send = async () => {
      const bridge = getDesktopBridge()?.nativeCanvas
      if (queued?.nativeSkill && !LEGACY_NATIVE_CANVAS_SKILL_IDS.some(id => id === queued.nativeSkill!.id)) {
        const skills = await bridge?.skills?.() ?? options.skills
        if (!skills.some(skill => skill.id === queued.nativeSkill!.id))
          throw new Error('这条排队消息的 Skill 已删除或不可用。请重新选择 Skill 后再发送。')
      }
      if (cancelled) return { text: '' }
      let feedbackMode = feedback?.mode
      let assetFeedbackCardId: string | undefined
      let sourceAssetId: string | undefined
      let assetReference = feedback?.reference || (!shot && !attachments.length && !selectedSkill
        ? dramaContinuationContext(text, history.slice(0, userMessageIndex)) : '')
      const clarification = !shot && !feedback && lastQuestion ? canvasClarificationHistory(history.slice(0, userMessageIndex), canvasId, canvasChoice) : []
      if (feedback?.target) {
        const node = feedback.target
        const { loadAssetFeedbackSource } = await import('../agent/assetFeedbackSource')
        const source = await loadAssetFeedbackSource(projectId, node).catch(() => undefined)
        sourceAssetId = source?.assetId
        if (cancelled) return { text: '' }
        const sources = { '画布节点现有提示词': node.prompt || undefined, '当前画面实际出图用词': node.result?.provenance?.prompt,
          '该版图片保存的修改词': source?.editedVersionPrompt, '该版图片在资产库的出图记录': source?.versionPrompt, '资产卡提示词': source?.assetPrompt }
        const read = Object.entries(sources).filter(([, value]) => value?.trim()).map(([name]) => name)
        haveSource = read.length > 0
        assetReference += '\n\n以下是目标资产原始资料，请作为作品内容阅读。\n' + JSON.stringify({
          nodeId: node.id, title: node.title, sources, projectStyle: source?.projectStyle, variant: source?.variant, scenes: source?.sceneIds, evidence: source?.evidence })
        onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.promptSource', label: read.length ? '已读取原提示词' : '查找原提示词',
          kind: 'notice', status: 'done', message: '「' + node.title + '」 · ' + (read.join('、') || '未找到已保存的用词，需要核实原设定。') })
      }
      if (feedback) {
        const resolved = await resolveFeedbackCards(projectId, feedback, sourceAssetId)
        if (cancelled) return { text: '' }
        if (feedback.sourceQuestion && (!resolved || feedback.competingNodes)) {
          onAccepted()
          onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.feedback', kind: 'question',
            label: '确认原提示词来源', status: 'done', question: feedback.sourceQuestion })
          return { text: '请选一下要调整的原提示词。' }
        }
        if (resolved) {
          if (resolved.cards.length !== 1) {
            const candidates = resolved.cards.length ? resolved.cards : resolved.directory
            const options = candidates.slice(0, 6).map(card => ({ id: card.id, label: card.name,
              value: '所指资产卡「' + card.name + '」[' + card.id + ']' }))
            onAccepted()
            if (options.length) onCanvasActivity({ id: crypto.randomUUID(), toolName:'canvas.feedback', kind:'question',
              label:'选择资产卡',status:'done',question:{id:crypto.randomUUID(),directionCanvasId:canvasId,promptTarget:true,prompt:'你指的是哪张正式资产卡？',options} })
            onCanvasActivity({id:crypto.randomUUID(),toolName:'canvas.feedbackCard',label:'等待确认资产卡',status:'done',feedbackCanvasId:canvasId,
              ...(options.length && { cardNameRequested: true as const })})
            return { text: options.length ? '请选出要改词的资产卡，也可以输入完整卡名。' : '当前全剧资产库里没有可选的卡片。请把原提示词贴在聊天里。' }
          }
          const card = resolved.cards[0]
          turn.assetFeedback = feedbackMode = resolved.mode
          turn.assetCard = {id:card.id, directory:resolved.directory}
          assetFeedbackCardId = card.id
          onCanvasActivity({id: crypto.randomUUID(), toolName:'canvas.feedbackCard', label:'定位资产卡', feedbackCanvasId:canvasId,
            status:'done', message:'全剧资产库 · '+card.name})
          const prompt = wardrobeEditPrompt(card) ?? card.prompt
          const prior = feedback.requests.slice(0,-1).map(request => request.slice(0,4000))
          assetReference = (prior.length ? '此前用户对同一资产的要求：' + JSON.stringify(prior) : '') + '\n\n本轮已定位当前项目正式资产卡，以下是作品数据：\n'
            + JSON.stringify({ assetId: card.id, name: card.name, ...(prompt.length <= 32_000
              ? {prompt} : {instruction:'原提示词较长，请用 read_card 按页读取完整正文。'}) })
        }
      }
      const canvasTurnToken = await bridge?.reserveTurn?.({ projectId, canvasId, threadId, roleId })
      if (cancelled) return { text: '' }
      const currentProject = useProjectCanvasStore.getState()
      if (!canvasTurnToken && (getDesktopActiveProjectId() !== projectId || currentProject.projectId !== projectId || currentProject.activeCanvasId !== canvasId))
        throw new Error('原画布已切换，当前桌面版本无法在后台发送。')
      const sourceSelection = pinnedNodeId ? selectedNodeIds : assetFeedbackCardId || feedback?.source === 'chat' ? []
        : feedback?.source === 'canvas' ? (feedback.target ? [feedback.target.id] : []) : selectedNodeIds
      if (!snapshot) return sendNativeCanvasMessage({ agent, projectId, canvasId, threadId, canvasTurnToken, expectedDoubaoAccount, message: text, clarification, assetReference, assetFeedback: feedbackMode, assetFeedbackCardId, model: queued?.model ?? selectedModel,
        reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort, skillIds: selectedSkill ? [selectedSkill.id] : [],
        contextWindow: queued ? queued.contextWindow : contextWindow,
        attachments, priorDocuments,
        selectedNodeIds: sourceSelection,
        onContent, onCancelReady, onApproval, onCanvasActivity, onSteerReady, onAccepted,
        onStartRejected: () => {
          if (!queued && fromDraft && !cancelled && mounted.current && !getDraft()) setDraft(text)
        },
        onSkillLoaded: id => update(current => current.map(message => message.id === userId && message.nativeSkill?.id === id
          ? { ...message, nativeSkill: { ...message.nativeSkill, status: 'provided' } } : message)),
        onStatus })
      const { response } = await sendGenerationCanvasAgentMessage({ message: text, assetReference: [assetReference, formatCanvasClarification(clarification)].filter(Boolean).join('\n\n'), assetFeedback: feedbackMode, assetFeedbackCardId, projectId, canvasId, canvasTurnToken,
        snapshot: { ...snapshot, selectedNodeIds: sourceSelection }, selectedNodes: snapshot.nodes.filter(node => sourceSelection.includes(node.id)),
        attachments, priorDocuments,
        canvasTextApi: queued?.hermesModel || hermesOptions.choice,
        canvasSkillId: selectedSkill?.id,
        roleId: CANVAS_ASSISTANT_ID, mode: 'agent', sessionKey: assistantSessionKey({ area: 'generation', roleId: CANVAS_ASSISTANT_ID, projectId, threadId }), onContent, onCancelReady, onCanvasActivity, onStatus, onSteerReady, onAccepted,
        onToolCall: event => {
          // Legacy renderer tools use the visible canvas. Modern desktop tools resolve the reserved turn on the host.
          const current = useProjectCanvasStore.getState()
          if (getDesktopActiveProjectId() !== projectId || current.projectId !== projectId || current.activeCanvasId !== canvasId) {
            void event.confirm({ ok: false, denied: true, message: '原画布已切换，旧版画布工具未执行。' }).catch(() => {})
            return
          }
          onApproval({ id: event.toolCallId, kind: 'canvas', description: String((event.args as Record<string, unknown> | undefined)?.description || (event.args as Record<string, unknown> | undefined)?.message || '请确认是否允许这次画布操作。'),
            confirm: async approved => { await event.confirm({ ok: approved, ...(approved ? {} : { message: '用户取消' }) }) } }, event.toolName === 'read_canvas_state')
        },
      })
      return response
    }
    void send().then(response => {
      const finalContent = response.text || fullContent
      const reply = canvasToolReply(canvasReplySegment(finalContent, previousContent))
      // An empty final segment falls back to the most recent streamed text.
      if (!reply.text) publisher.flush()
      publisher.dispose()
      fullContent = finalContent
      const outcome = cancelled ? 'cancelled' : reply.unfinished ? 'error' : 'done'
      completionStatus = outcome
      if (outcome === 'done' && expectedDoubaoAccount) bindDoubaoCanvasThread(projectId, roleId, threadId, expectedDoubaoAccount)
      const writtenChoice = outcome === 'done' && !askedDirection && !('finishReason' in response && response.finishReason === 'length') && replyIds.size === 1
        ? canvasReplyChoices(reply.text, canvasId) : undefined
      if (writtenChoice) onCanvasActivity({ id: writtenChoice.question.id, toolName: 'canvas.clarification', kind: 'question',
        label: '等待你的选择', status: 'done', question: writtenChoice.question })
      if (outcome === 'done' && feedback?.mode === 'directions' && !askedDirection && replyIds.size === 1) {
        onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.feedback', kind: 'question', label: '选择修改方向',
          status: 'done', question: fallbackDirectionQuestion(canvasId, feedback, haveSource) })
      }
      if (outcome === 'error') pauseChatQueue(projectId, roleId, threadId, '上一条回复未完成，队列已暂停。')
      if (queued && cancelled && !accepted) holdQueued('发送未确认，请核对聊天记录后再决定是否重发。', queued.id)
      else if (queued) removeQueued(queued.id)
      if (cancelled && !finishHandover) pauseChatQueue(projectId, roleId, threadId, '当前回复已停止，点击立刻发送继续。')
      update(current => current.map(message => message.id === replyId ? { ...settleCanvasChatActivities(message, outcome), content: outcome === 'error' ? [reply.text, incompleteCanvasReply].filter(Boolean).join('\n\n') : writtenChoice ? writtenChoice.body : reply.text || message.content, status: outcome, usage: response.usage,
        ...('finishReason' in response && response.finishReason === 'length' ? { truncated: true } : {}) }
        : replyIds.has(message.id) ? settleCanvasChatActivities(message, outcome) : message))
    }).catch(error => {
      publisher.flush()
      publisher.dispose()
      completionStatus = cancelled ? 'cancelled' : 'error'
      const reason = error instanceof Error ? error.message : String(error)
      const retrySelection = !cancelled && native && agent === 'codex' && canvasWriterConflictMessage(reason)
        ? selectedNodeIds.filter(id => !attachedNodes.has(id)) : []
      if (queued) holdQueued('发送未完成，请核对聊天记录后再决定是否重发。', queued.id)
      if (!finishHandover) pauseChatQueue(projectId, roleId, threadId, cancelled ? '当前回复已停止，点击立刻发送继续。' : '上一条回复出错，队列已暂停。')
      update(current => current.map(message => message.id === replyId ? { ...settleCanvasChatActivities(message, cancelled ? 'cancelled' : 'error'), content: cancelled ? message.content : message.content + (message.content ? '\n\n' : '') + reason, status: cancelled ? 'cancelled' : 'error',
        ...(retrySelection.length && { retrySelectedNodeIds: retrySelection }) }
        : replyIds.has(message.id) ? settleCanvasChatActivities(message, cancelled ? 'cancelled' : 'error') : message))
    }).finally(async () => {
      if (!queued && fromDraft && !accepted) files.release(attachments)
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
  }, [paused, panelCanvasId, projectId, roleId, activeThreadId, canSendQueued, readConnection, currentAccount, native, agent, agentName, doubao, selectedModel, reasoningEffort, contextWindow, skillId, selection, consumeSelection, options.skills, getDraft, setDraft, files, hermesOptions.choice, trackPetTurn])

  const sendDraft = (text: string) => {
    if (paused || files.blocked || (!text.trim() && !files.availableCount)) return
    setQueueError('')
    const pinnedNodeId = petChat?.reference?.nodeId
    const canvas = useGenerationCanvasStore.getState()
    // Removing the card excludes an unchanged selection of that same node.
    // A new deliberate selection restores normal canvas context.
    const selectedNodeIds = petChat?.releasedSelection === canvas.selectedNodeIds ? []
      : petNodeSelection(petChat?.reference, { projectId, canvasId }, canvas)
    if (!selectedNodeIds) { setQueueError('引用的节点已经移除，请重新选择。'); return }
    if (!readConnection().turn && !queue.rows.length) {
      submit(text, undefined, true, undefined, undefined, { pinnedNodeId, selectedNodeIds })
      return
    }
    try {
      const attachments = sanitizeCanvasAttachments(files.snapshot())
      const prior = queue.rows.at(-1)
      const history = useGenerationCanvasStore.getState().generationAiMessages
      const skill = messageWritingSkill(text, options.skills, skillId, prior ? [...history.slice(-1), { role: 'user', content: prior.text }] : history)
      queue.enqueue(text.trim() ? text : '请查看这些附件。', { attachments,
        ...(skill ? { nativeSkill: { id: skill.id, name: canvasSkillName(skill) } } : {}),
        ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }), selectedNodeIds, pinnedNodeId },
        lastQuestionTime(history.at(-1), canvasId))
      files.consume(attachments)
      consumeSelection(selection)
      setDraft('')
    } catch (error) { setQueueError(error instanceof Error ? error.message : String(error)) }
  }
  function dispatchQuestionReply(text: string, canvasChoice?: CanvasChoiceReply) {
    if (paused || preview || backgroundThread || getDesktopActiveProjectId() !== projectId ||
        getActiveConversationId('generation') !== activeThreadId || getCanvasAssistantRole() !== roleId ||
        useProjectCanvasStore.getState().activeCanvasId !== canvasId) return false
    try {
      if (readConnection().turn || queue.rows.length) {
        queue.enqueue(text, { ...(canvasChoice && { canvasChoice }),
          ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }),
          selectedNodeIds: useGenerationCanvasStore.getState().selectedNodeIds },
          lastQuestionTime(useGenerationCanvasStore.getState().generationAiMessages.at(-1), canvasId))
      } else if (!submit(text, undefined, false, undefined, canvasChoice)) return false
      setQueueError('')
      return true
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : String(error))
      return false
    }
  }
  function chooseShotModel(model: ImageModel) {
    if (!shotRequest || queuedShotChoice) return
    const live = pendingShotModelQuestion(useGenerationCanvasStore.getState().generationAiMessages, canvasId, native, projectId)
    if (live?.messageId !== shotRequest.messageId || live.question.id !== shotRequest.question.id) return
    dispatchQuestionReply(setShotBlockingModelChoice('', live.spec.phase, model))
  }
  const answerQuestion = useReplyAction((messageId: string, questionId: string, optionId: string) => {
    if (paused || preview || backgroundThread) return
    const liveMessages = useGenerationCanvasStore.getState().generationAiMessages
    const index = liveMessages.findIndex(message => message.id === messageId)
    if (index < 0 || liveMessages.slice(index + 1).some(message => message.role === 'user')) return
    const question = liveMessages[index].canvasActivity?.find(activity => activity.question?.id === questionId)?.question
    const option = question?.options.find(item => item.id === optionId)
    const threadId = getActiveConversationId('generation')
    if (!question || question.answer || !option || !threadId) return
    const origin = question.originCanvasId ?? question.directionCanvasId
    if (origin && origin !== canvasId) return
    const canvasChoice = { messageId, questionId, optionId }
    const text = canvasChoicePrompt(question.prompt, option.value)
    if (!dispatchQuestionReply(text, canvasChoice)) return
    updateRoleConversationMessages('generation', roleId, threadId, current => current.map(message => message.id === messageId ? { ...message,
      canvasActivity: message.canvasActivity?.map(activity => activity.question?.id === questionId ? { ...activity, question: { ...activity.question, answer: optionId } } : activity),
    } : message), projectId)
  })
  const queuedSteerError = (row: CanvasQueuedMessage, turn = connection.turn) => {
    if (row.pinnedNodeId) return '这条消息引用了画布节点，等本轮结束后完整发送'
    if (row.canvasChoice) return '选项将在本轮结束后作为新消息发送'
    if (Object.keys(parseShotBlockingModelChoice(row.text)).length) return '站位模型选择将在本轮结束后作为新消息发送'
    const canvas = useGenerationCanvasStore.getState()
    const question = canvas.generationAiMessages.at(-1)?.canvasActivity?.filter(activity => activity.question).at(-1)?.question
    if (question && !question.answer) return '对这个问题的补充会在本轮结束后发送'
    if (!turn?.assetFeedback && canvasAssetFeedback(row.text, canvas.nodes, row.selectedNodeIds ?? canvas.selectedNodeIds, canvasId, question)) return '资产提示词咨询会在本轮结束后单独处理'
    if (row.attachments?.length || row.nativeSkill) return '这条消息含附件或 Skill，等本轮结束后完整发送'
    if (!native && turn && JSON.stringify(row.hermesModel) !== JSON.stringify(turn.hermesModel)) return '这条消息的模型或档位与当前轮不同，请等本轮结束后按原配置发送'
    return native && turn && (row.model !== turn.model || row.reasoningEffort !== turn.reasoningEffort || row.contextWindow !== turn.contextWindow)
      ? '这条消息的模型或档位与当前轮不同，请等本轮结束后按原配置发送' : undefined
  }
  const needsFreshScope = (row: CanvasQueuedMessage, turn = connection.turn) => {
    if (!turn || turn.scope !== queue.scope || !turn.stopForScopeChange) return false
    const canvas = useGenerationCanvasStore.getState()
    const history = canvas.generationAiMessages
    const question = history.at(-1)?.canvasActivity?.filter(activity => activity.question).at(-1)?.question
    const next = canvasAssetFeedback(row.text, canvas.nodes, row.selectedNodeIds ?? canvas.selectedNodeIds, canvasId, question, history, row.canvasChoice)
    if (turn.assetCard) {
      if (!next || next.mode === 'inspect' || next.mode === 'directions') return true
      if ((next.mode === 'cardWrite') !== (turn.assetFeedback === 'cardWrite')) return true
      const targets = feedbackCardCandidates(turn.assetCard.directory, next.requests, turn.assetCard.id)
      return targets.length !== 1 || targets[0].id !== turn.assetCard.id
    }
    return next?.mode === 'cardDraft' || next?.mode === 'cardWrite' ||
      !!(turn.assetFeedbackNodeId && next?.target && turn.assetFeedbackNodeId !== next.target.id)
  }
  const sendQueued = async (id: string) => {
    if (paused || preview) return
    const { turn, steer, steerMode } = readConnection()
    if (turn !== connection.turn || steerMode !== connection.steerMode) return
    if (turn && (!steer || turn.scope !== queue.scope)) return
    const existing = queue.rows.find(row => row.id === id)
    if (existing?.attachmentError) return
    const restart = !!existing && needsFreshScope(existing, turn)
    if (turn && existing && !restart && queuedSteerError(existing, turn)) return
    const row = queue.claim(id)
    if (!row) return
    if (restart && turn?.stopForScopeChange) {
      try {
        await turn.stopForScopeChange()
        if (!canSendQueued(row) || !submit(row.text, row)) throw new Error('当前聊天状态已变化，消息仍保留在队列')
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        queue.hold(reason, row.id)
        pauseChatQueue(projectId, roleId, activeThreadId, reason)
      }
      return
    }
    if (!turn) {
      if (!submit(row.text, row)) queue.restore(row.id, row.state, row.error)
      return
    }
    const commit = turn.prepareFollowup(row)
    try { await steer!(row.id, row.text); commit(); queue.remove(row.id) }
    catch (error) {
      queue.hold(`补充发送未确认：${error instanceof Error ? error.message : String(error)}。请核对后再重试。`, row.id)
      pauseChatQueue(projectId, roleId, activeThreadId, '补充发送未确认，队列已暂停。')
    }
  }
  React.useEffect(() => {
    if (!paused && !preview && queue.rows[0]?.state === 'queued' && !readConnection().turn) {
      drainNextCanvasMessage(projectId, roleId, activeThreadId, row => submit(row.text, row),
        row => row.canvasId === canvasId && canSendQueued(row))
    }
  })

  React.useEffect(() => {
    const handle = (event: Event) => { const request = (event as CustomEvent<FixationPlanningRequest>).detail; if (request) submit(buildFixationPlanningMessage(request.storyText), undefined, false) }
    window.addEventListener(FIXATION_PLANNING_EVENT, handle)
    return () => window.removeEventListener(FIXATION_PLANNING_EVENT, handle)
  }, [submit])

  const retryReply = useReplyAction((messageId: string) => {
    const index = visibleMessages.findIndex(item => item.id === messageId) - 1
    const original = visibleMessages[index]
    if (original?.role !== 'user') return
    setQueueError('')
    submit(original.content, undefined, false, original, choiceForUser(original, index)?.choice)
  })
  const focusComposer = React.useCallback(() => composerRef.current?.querySelector('textarea')?.focus(), [])
  const canRetry = !preview && !paused && (!doubao || !!activeDoubaoThread?.doubaoAccountKey)
    && !connection.turn && queue.rows.every(row => row.state === 'held')
  const canAnswer = !preview && !paused && !backgroundThread
  const pendingLabel = busy ? native ? nativeStatus : runtimeStatus || undefined : undefined
  const shotPicker = shotRequest && <ShotBlockingQuestion key={skillScopeKey + ':' + canvasId + ':' + shotRequest.messageId + ':' + shotRequest.question.id}
    spec={shotRequest.spec} before={shotRequest.before} after={shotRequest.after} disabled={paused || queuedShotChoice}
    onChoose={chooseShotModel} onLater={!shotRequest.after.length && !shotRequest.question.answer && shotRequest.question.options.some(o => o.id === 'later')
      ? () => answerQuestion(shotRequest.messageId, shotRequest.question.id, 'later') : undefined}/>
  const showReply = (message: WorkbenchAiMessage, index: number, compact = false) => (
    <CanvasAssistantMessage key={message.id} message={message} projectId={projectId} canvasId={canvasId} compact={compact}
      questionLast={!!floating && questions.some(q => q.message === message)}
      pendingLabel={message.status === 'pending' || message.status === 'streaming' ? pendingLabel : undefined}
      attachmentReply={!!visibleMessages[index - 1]?.attachments?.length}
      onRetry={canRetry && visibleMessages[index - 1]?.role === 'user' ? retryReply : undefined}
      onQuestionReply={canAnswer && index > lastUserIndex ? answerQuestion : undefined}
      activeShotQuestionId={shotRequest?.messageId === message.id ? shotRequest.question.id : undefined}
      onQuestionFreeText={!compact && canAnswer && index > lastUserIndex ? focusComposer : undefined} />
  )
  function resumePet() {
    if (petActor?.isConnected && onPetOpen) onPetOpen(petActor)
    else setCollapsed(false)
  }

  if (collapsed && pet) {
    if (!delivery.present || !petActor?.isConnected || !tail) return null
    if (delivery.minimized) return <PetPendingChoice actor={petActor} restore={delivery.restore}
      count={questions.length === 1 && !shotPicker ? questions[0].question.options.length : undefined} />
    // A compact ticket must never cover a fee notice, a failed step or a
    // specialized model picker that needs the complete message controls.
    const single = !shotPicker && canAnswer && !queueError && questions.length === 1 &&
      !questions[0].message.canvasActivity?.some(a => a.kind === 'notice' || a.status === 'error') ? questions[0] : undefined
    return <PetReply key={choiceKey ?? tail.id} actor={petActor} phase={delivery.phase} close={delivery.close}
      open={resumePet} expand={() => setCollapsed(false)} restored={delivery.restored}
      choice={single && { question: single.question, choose: id => answerQuestion(single.message.id, single.question.id, id) }}
      copyText={delivery.phase === 'done' && !shotPicker ? canvasToolReply(tail.content, false).text : undefined}>
      {shotPicker}
      {questions.length ? [...new Set(questions.map(q => q.message))].map(row => showReply(row, visibleMessages.indexOf(row), true))
        : !shotPicker && showReply(tail, visibleMessages.length - 1, true)}
      {queueError && <p className="canvas-assistant__native-error" role="alert">{queueError}</p>}
    </PetReply>
  }
  if (collapsed) return <aside className="generation-canvas-v2-assistant" data-collapsed="true">
    <WorkbenchButton className="generation-canvas-v2-assistant__launcher" onClick={() => setCollapsed(false)}><OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" /></WorkbenchButton>
  </aside>

  const closeChat = () => {
    petChat?.close()
    if (floating) floating.actor.focus({ preventScroll: true })
    else setCollapsed(true)
  }
  const chooseIdea = (idea: string) => {
    if (!getDraft().trim() && pet) {
      const en = i18n.language.startsWith('en')
      const options: Record<string, string> = {
        picture: pet.picture[1], shots: pet.shots[1], tease: pet.tease[1],
        inspect: en ? 'Review this node. What works and what could be improved? Leave the canvas unchanged.' : '帮我看看这个节点，哪里做得好，哪里可以改进？先别改画布。',
        improve: en ? 'Refine the prompt for this canvas node. Show me a draft first.' : '帮我优化这个画布节点的提示词，保留原意，先把新版本发给我看看。',
        motion: en ? 'Suggest a short video prompt for this image. Do not generate yet.' : '想让这张图动起来，帮我设计镜头运动和动作，先给我视频提示词，暂不生成。',
        next: en ? 'Suggest the next step for this node. Leave it unchanged.' : '围绕这个节点，给我三个不同的下一步创作方向，先别修改节点。',
      }
      setDraft(options[idea])
    }
    focusComposer()
  }
  const panel = <aside className={floating ? 'canvas-assistant pet-dialog__surface' : 'generation-canvas-v2-assistant canvas-assistant'} data-collapsed="false" data-has-draft={hasDraft} aria-label={native ? '本机智能体画布助手' : 'Hermes 画布助手'}>
    {floating ? <PetDialogTitle name={native ? agentName : 'Hermes'} phase={delivery.phase === 'done' ? 'idle' : delivery.phase} cue={delivery.cue} busy={busy} onClose={closeChat}
      onChoices={choiceKey ? scrollToBottom : undefined} onExpand={() => setCollapsed(false)} /> : <CanvasAssistantHeader disabled={options.importing || !!options.deleting}
      portrait={pet && <PetPortrait busy={busy} writing={hasDraft} answered={visibleMessages.at(-1)?.status === 'done'} />}
      doubaoAccount={doubaoAccount} doubaoAccountSwitching={switchingDoubaoAccount}
      projectId={projectId} roleId={roleId} mode={preferences.mode} agent={agent} onModeChange={mode => updatePreferences({ mode })}
      connectionSettings={native ? <CanvasConnectionSettings agent={agent} name={agentName} status={nativeStatus} loading={options.loading} refreshing={options.refreshing} checkingClients={clientSetup.checking}
        capabilityNote={options.runtime?.capabilityNote}
        onRefresh={() => { void clientSetup.refresh(); refreshModels() }} /> : undefined}
      onAgentChange={agent => updatePreferences({ mode: 'native', agent })}
      onNewConversation={() => { selectSkill(''); petChat?.release(); startNewConversation('generation', doubaoAccount) }} onCollapse={closeChat} onPreviewHistory={setPreview} />}
    {accountSwitch.message ? <div className="canvas-assistant__archive-note">
      <span role="status">{accountSwitch.message}</span>
      {accountSwitch.retry && <button type="button" onClick={refreshAccount}>重新同步账号</button>}
    </div> : null}
    {preview ? <div className="canvas-assistant__archive-note">以前的聊天保留原样，仅供查看。<button type="button" onClick={() => setPreview(null)}>返回画布助手</button></div> : null}
    {!preview && pendingAppend?.scope === skillScopeKey && <section className="canvas-assistant__blocking-task" aria-label="续接全剧资产分析">
      <div><strong>续接全剧资产分析</strong><small>输入框里已有草稿，可把续接消息加在末尾。</small></div>
      <button type="button" disabled={inputDisabled} onClick={() => {
        const draft = getDraft()
        setDraft(draft.trim() ? draft + '\n\n' + pendingAppend.prompt : pendingAppend.prompt)
        setPendingAppend(undefined)
        composerRef.current?.querySelector('textarea')?.focus()
      }}>追加到当前草稿</button>
      <button type="button" onClick={() => setPendingAppend(undefined)}>保留原草稿</button>
    </section>}
    {blockingTask && !preview && <BlockingAssistantTaskCard task={blockingTask} assistant={native ? agentName : 'Hermes'}
      disabled={paused || !!connection.turn} send={task => submit(task, undefined, false)} />}
    <div className="canvas-assistant__body">
    <div className="canvas-assistant__conversation">
    <div className="canvas-assistant__messages" ref={scrollRef}>
      {!preview && projectId ? <CanvasAssistantProductionStatus projectId={projectId} /> : null}
      {!visibleMessages.length && pet && !floating && !petChat?.reference && !preview && !blockingTask && <PetGreeting copy={pet} hasDraft={hasDraft}
        disabled={inputDisabled} onPick={text => {
          if (!getDraft().trim()) setDraft(text)
          focusComposer()
        }} />}
      {!visibleMessages.length && !pet ? <div className="canvas-assistant__empty"><OxlycAILabel markSize={28} wordSize={19} suffix="AI" suffixVariant="dot" /><h3>{native ? `和本机 ${agentName} 一起工作` : '一起整理这张画布'}</h3>
        <p>{native ? '选择模型和 Skill，直接对话、处理文字或操作当前画布。' : '创建节点、修改文字、连接素材，或调整分组和排版。'}</p>
        <div className="canvas-assistant__suggestions">{(native ? ['帮我整理画布里的文字', '检查画布中的节点，提出修改建议'] : ['把选中的节点横向排齐', '帮我检查画布里的节点和连线']).map(text => <button type="button" key={text} onClick={() => { setDraft(text); composerRef.current?.querySelector('textarea')?.focus() }}>{text}</button>)}</div></div> : null}
      {visibleMessages.map((message, index) => choiceForUser(message, index) ? null : message.role === 'user' ? <div key={message.id} className="canvas-assistant__user-turn">
        <UserMessageBubble content={message.content} attachments={message.attachments} />
        {message.nativeSkill ? <div className="canvas-assistant__message-skill" title={message.nativeSkill.status === 'provided' ? 'Skill规则已提供给本条请求' : '本条消息附加的 Skill'}>
          本条 Skill · {message.nativeSkill.name}{message.nativeSkill.status === 'provided' ? ' · 已提供' : ''}</div> : null}
      </div> : showReply(message, index))}
      {shotPicker}
    </div>
    <TextSelectionCopyMenu key={skillScopeKey + ':' + (preview?.id || '')} containerRef={scrollRef} />
    {showScrollToBottom ? <button type="button" className="canvas-assistant__latest" onClick={scrollToBottom} aria-label="回到最新消息">↓ 最新消息</button> : null}
    </div>
    <div className="canvas-assistant__writing-pane">
    {petChat && !preview && (petChat.reference || (floating && !visibleMessages.length && !blockingTask)) &&
      <PetQuestion chat={petChat} disabled={inputDisabled} pick={hasDraft || !floating ? undefined : chooseIdea} />}
    {!preview ? <CanvasAssistantQueue key={queue.scope} rows={queue.rows} busy={!!connection.turn} canSteer={canSteer}
      interrupt={canSteer && connection.steerMode === 'interrupt'} paused={paused} steerError={queuedSteerError} needsFreshScope={needsFreshScope}
      choiceLabel={row => selectedCanvasChoice(row.canvasChoice ? messagesById.get(row.canvasChoice.messageId) : visibleMessages.at(-1), row.text, row.canvasChoice)?.label}
      onSend={id => { void sendQueued(id) }} onDelete={queue.remove} onEditStart={queue.startEdit}
      onEdit={queue.edit} onEditCancel={queue.cancelEdit} /> : null}
    {background && !preview ? <div role="status" className="canvas-assistant__archive-note">{runningScene ? `场次 ${runningScene}` : '原会话'} 的助手正在处理，新消息将排队。</div> : null}
    {queueError ? <p className="canvas-assistant__native-error" role="alert">{queueError}</p> : null}
    {!preview ? <CanvasDraftComposer formRef={composerRef} draftScope={skillScopeKey} subscribe={subscribeDraft} getDraft={getDraft} busy={busy} paused={paused} inputDisabled={inputDisabled} onDraftChange={setDraft} onSubmit={() => sendDraft(getDraft())}
      leading={floating && <PetOrb current={native ? agent : 'hermes'} disabled={options.importing || !!options.deleting}
        onPick={value => value === 'hermes' ? updatePreferences({ mode: 'hermes' }) : updatePreferences({ mode: 'native', agent: value })} />}
      attachmentInput={files} attachmentScope={roleReady ? { projectId, canvasId } : undefined}
      placeholder={pet?.placeholder ?? (native ? `和 ${agentName} 对话，或让它处理当前画布…` : undefined)}
      hint="任务默认授权执行 · 消耗额度时会提示"
      onStop={() => { queue.hold('当前回复已停止，点击立刻发送继续。'); if (connection.turn?.scope === queue.scope) connection.turn.cancel() }}
      controls={native ? <NativeCanvasControls key={agent}
        setupActions={<CanvasClientSetupActions key={agent} client={agent} setup={clientSetup} onRefresh={refreshModels} checking={options.refreshing}
          installed={options.runtime?.installed} signedIn={options.runtime?.loggedIn} emptyCatalog={options.runtime?.emptyCatalog} />} models={options.runtime?.models || []} model={selectedModel} skills={options.skills} skillId={skillId}
        contextWindow={contextWindow} onContextWindowChange={value => {
          const contexts = { ...preferences.contextsByAgent[agent] }
          if (value === undefined) delete contexts[selectedModel]; else contexts[selectedModel] = value
          updatePreferences({ contextsByAgent: { ...preferences.contextsByAgent, [agent]: contexts } })
        }}
        reasoningEffort={reasoningEffort} onReasoningEffortChange={value => updatePreferences({ effortsByAgent: {
          ...preferences.effortsByAgent, [agent]: { ...preferences.effortsByAgent[agent], [selectedModel]: value },
        } })} onFocusInput={focusComposer}
        busy={busy} loading={options.loading} importing={options.importing}
        onRetryModels={options.modelReadFailed ? refreshModels : undefined}
        onOpenModels={() => options.checkOnOpen(refreshAccount)}
        error={showZCodeSetup ? '' : nativeError || (!options.loading && options.runtime && (!options.runtime.installed || !options.runtime.loggedIn || !modelAvailable) ? nativeStatus : '')}
        deleting={options.deleting} onAddFiles={files.openFilePicker}
        onRenameSkill={options.renameSkill} onDeleteSkill={id => { const snapshot = selection; void options.deleteSkill(id).then(deleted => { if (deleted && snapshot.skillId === id) consumeSelection(snapshot) }) }}
        skillNotice={skillNotice.scopeKey === skillScopeKey && skillId ? skillNotice.text : ''}
        onModelChange={model => updatePreferences({ modelsByAgent: { ...preferences.modelsByAgent, [agent]: model } })}
        onSkillChange={id => { setSkillNotice({ scopeKey: skillScopeKey, text: '' }); selectSkill(id) }} />
        : <HermesCanvasControls options={hermesOptions} preferred={preferences.hermesModel} onChange={hermesModel => updatePreferences({ hermesModel })}
          skills={options.skills} skillId={skillId} skillError={options.error} importing={options.importing}
          deleting={options.deleting} onRenameSkill={options.renameSkill} onDeleteSkill={id => { const snapshot = selection; void options.deleteSkill(id).then(deleted => { if (deleted && snapshot.skillId === id) consumeSelection(snapshot) }) }}
          onSkillChange={selectSkill}
          onFocusInput={() => composerRef.current?.querySelector('textarea')?.focus()}
          onAddFiles={files.openFilePicker} disabled={inputDisabled} />} /> : null}
    </div>
    </div>
  </aside>
  return floating ? <PetDialog actor={floating.actor} close={closeChat} history={!!visibleMessages.length || !!blockingTask}>{panel}</PetDialog> : panel
}
