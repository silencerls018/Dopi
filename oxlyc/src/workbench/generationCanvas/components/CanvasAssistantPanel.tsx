import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { activityText, attachmentRequestText } from '../agent/canvasActivityText'
import { CanvasClientSetupActions } from '../../settings/CanvasClientSetupActions'
import { useCanvasClientSetup } from '../../settings/useCanvasClientSetup'
import { verifyCanvasLogin } from '../../settings/canvasLoginChecks'
import { isCanvasLogoutClient } from '../../../../electron/shared/canvasClientSetup'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { createStore } from 'zustand/vanilla'
import { OxlycAILabel, WorkbenchButton } from '../../../design'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { canvasScriptRequest } from '../../../../electron/shared/canvasScriptReference'
import { verifyDoubaoCanvasChatAccount } from '../agent/nativeCanvasClient'
import { nativeCanvasAgentNames } from '../agent/nativeCanvasAgents'
import { nativeCanvasReasoning } from '../agent/nativeCanvasReasoning'
import { useCanvasAssistantPreferences, useNextMessageSkill } from '../agent/canvasAssistantPreferences'
import { getCanvasAssistantConnection, useCanvasAssistantTurn } from '../agent/canvasAssistantTurn'
import { queuedInputError } from '../agent/canvasSteerSelection'
import { alignDoubaoCanvasAccount, bindDoubaoCanvasThread, getActiveConversationId, getCanvasAssistantRole, getConversationsRevision, readCanvasMessageQueue, startNewConversation, switchCanvasAssistantRole, updateRoleConversationMessages, isProjectConversationReady, subscribeConversations } from '../../ai/conversationPersistence'
import { listThreads, type ConversationThread } from '../../ai/conversationThreads'
import { UserMessageBubble } from '../../ai/AssistantMessageView'
import { TextSelectionCopyMenu } from '../../common/TextSelectionCopyMenu'
import { canvasToolReply } from '../agent/canvasToolReply'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { canvasAssetFeedback } from '../agent/assetFeedback'
import { canvasImageRequest, explicitImageContinuation } from '../../../../electron/shared/canvasImageRequest'
import { feedbackCardCandidates } from '../agent/assetFeedbackCards'
import { canvasChoicePrompt, isCanvasWritingQuestion, selectedCanvasChoice } from '../agent/canvasChatMessages'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'
import { CanvasAssistantProductionStatus } from '../../production/CanvasAssistantProductionStatus'
import { useChatAutoScroll } from '../../ai/useChatAutoScroll'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { CanvasDraftComposer } from './CanvasAssistantComposer'
import { CanvasAttachmentActions, type AttachmentRequest } from './CanvasAttachmentActions'
import { isShotBlockingDraftRequest } from './shotBlockingDraft'
import { ShotBlockingQuestion } from './ShotBlockingQuestion'
import { useShotBlockingControls, type ImageModel } from './shotModelCatalog'
import { pendingShotModelQuestion } from '../agent/pendingShotModelQuestion'
import { parseShotBlockingModelChoice, setShotBlockingModelChoice } from '../../../../electron/shared/shotBlockingModelChoice'
import { CanvasAssistantHeader } from './CanvasAssistantHeader'
import { useCanvasPetEnabled } from './pet/petPreference'
import { PetGreeting, PetPortrait } from './pet/PetGreeting'
import { petChatCopy, usePetComposerFocus, usePetReference, type IncomingWire, type PetConversation } from './pet/petChat'
import { PetDialog, PetDialogTitle, PetNodeIdeas, PetReference, type PetNodeIdea } from './pet/PetDialog'
import { usePetAgentNavigation } from './pet/usePetAgentNavigation'
import { PetPendingChoice, PetReply } from './pet/PetReply'
import { petQuestions, usePetDelivery, type PetWorkCue, type PetWorkPhase } from './pet/petWork'
import { petNodeSelection, type PetNodePin } from './pet/petNodeReference'
import { scriptTurn, usePetScriptTurn, type PetScriptTurn } from './pet/petScriptTurn'
import { isScriptDocumentNode } from '../model/scriptDocument'
import { CanvasConnectionSettings } from './CanvasConnectionSettings'
import { CanvasAccountAction } from '../../settings/CanvasAccountAction'
import { NativeCanvasControls, NativeCanvasNotice } from './NativeCanvasControls'
import { HermesCanvasControls } from './HermesCanvasControls'
import { useHermesCanvasModel } from './useHermesCanvasModel'
import { HermesRuntimeNotice } from './HermesCanvasRuntime'
import { useHermesCanvasRuntime } from './useHermesCanvasRuntime'
import { useNativeCanvasOptions } from './useNativeCanvasOptions'
import { canvasSkillName, messageWritingSkill } from '../agent/messageWritingSkill'
import { useDoubaoCanvasAccountSwitch } from './useDoubaoCanvasAccountSwitch'
import { useNativeCanvasAttachments } from './useNativeCanvasAttachments'
import { useAssistantFileDrop } from './pet/assistantFileDrop'
import { doubaoChatAttachmentError, isCanvasPromptDocument, sanitizeCanvasAttachments } from '../../../../electron/shared/canvasAttachments'
import { lastQuestionTime, pauseChatQueue, useCanvasAssistantQueue } from './useCanvasAssistantQueue'
import { drainNextCanvasMessage } from '../agent/drainNextCanvasMessage'
import { CanvasAssistantQueue } from './CanvasAssistantQueue'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { FIXATION_PLANNING_EVENT, buildFixationPlanningMessage, type FixationPlanningRequest } from '../agent/fixationLauncher'
import { useBlockingAssistantTask } from '../../dramaAssets/blockingAssistantTask'
import { BlockingAssistantTaskCard } from './BlockingAssistantTaskCard'
import { useDramaAnalysisContinuation } from '../agent/dramaAnalysisContinuation'
import { useCanvasMessageSubmit } from './useCanvasMessageSubmit'
import { promptSelection } from '../agent/canvasPromptTask'
import { independentTask } from '../agent/independentTask'
import { conversationScope, previousOperation } from '../agent/canvasConversationScope'
import { CanvasAssistantScope } from './CanvasAssistantScope'
import { ConversationStorageNotice } from './ConversationStorageNotice'
import { conversationContext } from '../agent/directCanvasHistory'
import '../styles/canvasAssistant.css'

// Historical messages keep stable handlers, but clicks must use the latest committed conversation and model.
function useReplyAction<Args extends string[]>(action: (...args: Args) => void) {
  const current = React.useRef(action)
  React.useLayoutEffect(() => { current.current = action }, [action])
  return React.useCallback((...args: Args) => current.current(...args), [])
}

export default function CanvasAssistantPanel({ onCollapsedChange, petFocus, petChat, petActor, onPetOpen, onPetWork, onScriptTurn, onDraftDocument, incoming, onWireAccepted }: {
  incoming?: IncomingWire
  onWireAccepted?: () => void
  onDraftDocument?: (nodeId?: string) => void
  onScriptTurn?: (turn?: PetScriptTurn) => void
  onCollapsedChange?: (value: boolean) => void
  petFocus?: React.MutableRefObject<boolean>
  petChat?: PetConversation
  petActor?: HTMLButtonElement | null
  onPetOpen?: (actor: HTMLButtonElement) => void
  onPetWork?: (phase: PetWorkPhase, cue?: PetWorkCue, pin?: PetNodePin) => void
}): React.JSX.Element | null {
  const { t, i18n } = useTranslation()
  const pet = useCanvasPetEnabled() ? petChatCopy(i18n.language) : null
  const projectId = getDesktopActiveProjectId() || ''
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId) || ''
  const resetting = useProjectTaskHistoryState(state => state.resettingProjectId === projectId)
  React.useSyncExternalStore(subscribeConversations, getConversationsRevision)
  const conversationsReady = isProjectConversationReady(projectId)
  const { preferences, updatePreferences, scopeKey } = useCanvasAssistantPreferences(projectId, canvasId)
  const native = preferences.mode === 'native'
  const apiMode = preferences.mode === 'direct'
  const localDraft = native || apiMode
  const agent = preferences.agent
  const agentName = activityText(nativeCanvasAgentNames[agent])
  const roleId = apiMode ? canvasNativeAssistantRoleId(canvasId, 'dopi') : native ? canvasNativeAssistantRoleId(canvasId, agent) : CANVAS_ASSISTANT_ID
  const roleReady = getCanvasAssistantRole() === roleId
  const activeThreadId = getActiveConversationId('generation') || ''
  const blockingTask = useBlockingAssistantTask(({ pending }) => pending?.projectId === projectId && (!pending.shot || pending.shot.canvasId === canvasId) ? pending : null)
  const continuation = useDramaAnalysisContinuation(state =>
    state.pending?.projectId === projectId && state.pending.canvasId === canvasId ? state.pending : undefined)
  const [pendingAppend, setPendingAppend] = React.useState<{ scope: string; prompt: string; source?: 'scene' }>()
  const messages = useGenerationCanvasStore(state => state.generationAiMessages)
  const setHermesDraft = useGenerationCanvasStore(state => state.setGenerationAiDraft)
  const hermesDrafts = React.useRef(new Map<string, string>())
  const hermesDraftOwner = React.useRef<{key:string;thread:string;text:string;project:string}>(undefined)
  const hermesDraftKey = JSON.stringify([projectId,canvasId,activeThreadId])
  const hermesThreadKey = JSON.stringify([projectId,activeThreadId])
  React.useLayoutEffect(() => {
    const prior=hermesDraftOwner.current
    if (localDraft || !conversationsReady || !roleReady || !activeThreadId || prior?.key===hermesDraftKey) return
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
  }, [localDraft, conversationsReady, roleReady, activeThreadId, projectId, hermesThreadKey, hermesDraftKey, setHermesDraft])
  // The panel only needs to know whether to keep the dock open. The composer subscribes to the text.
  const [nativeDrafts] = React.useState(() => createStore<Record<string, string>>(() => ({})))
  const nativeDraftKey = JSON.stringify([scopeKey, apiMode ? 'dopi' : agent, activeThreadId])
  const subscribeDraft = localDraft ? nativeDrafts.subscribe : useGenerationCanvasStore.subscribe
  const getDraft = React.useCallback(() => localDraft ? nativeDrafts.getState()[nativeDraftKey] || ''
    : useGenerationCanvasStore.getState().generationAiDraft, [localDraft, nativeDrafts, nativeDraftKey])
  const hasDraft = React.useSyncExternalStore(subscribeDraft, () => !!getDraft().trim())
  const setDraft = React.useCallback((value: string) => {
    if (localDraft) nativeDrafts.setState({ [nativeDraftKey]: value })
    else {
      if (hermesDraftOwner.current?.key===hermesDraftKey) hermesDraftOwner.current.text=value
      setHermesDraft(value)
    }
  }, [localDraft, nativeDrafts, nativeDraftKey, hermesDraftKey, setHermesDraft])
  const dockClosed = useGenerationCanvasStore(state => state.generationAiCollapsed)
  const floating = dockClosed ? petChat : undefined
  const collapsed = dockClosed && !floating
  const setCollapsed = useGenerationCanvasStore(state => state.setGenerationAiCollapsed)
  const connection = useCanvasAssistantTurn(state => getCanvasAssistantConnection(projectId, roleId, activeThreadId, state))
  const readConnection = React.useCallback(() => getCanvasAssistantConnection(projectId, roleId, activeThreadId), [projectId, roleId, activeThreadId])
  const [skillNotice, setSkillNotice] = React.useState({ scopeKey: '', text: '' })
  const [queueError, setQueueError] = React.useState('')
  const owner = scopeKey + ':' + roleId
  const skillScopeKey = JSON.stringify([owner, activeThreadId])
  const { pin: taskPin, reference, release, selection: canvasSelection, prepareReferenceRelease } = usePetReference({
    projectId, canvasId, roleId, threadId: activeThreadId, scope: skillScopeKey,
    ready: roleReady && conversationsReady && !!activeThreadId && !resetting, incoming, onWireAccepted,
  })
  const files = useNativeCanvasAttachments(roleReady, skillScopeKey, projectId, canvasId)
  const queue = useCanvasAssistantQueue(projectId, canvasId, roleId, activeThreadId)
  const { scope: queueScope } = queue
  const busy = !!connection.turn && connection.turn.scope === queueScope
  const targetId = busy && queue.rows.length ? connection.turn?.turnSelection?.single?.id : undefined
  const readTarget = (state: ReturnType<typeof useGenerationCanvasStore.getState>) =>
    targetId ? state.nodes.find(node => node.id === targetId) ?? null : null
  const currentTarget = useGenerationCanvasStore(readTarget)
  const runtimeStatus = busy && connection.status ? activityText(connection.status) : ''
  const canSteer = busy && !!connection.steer
  const background = !busy ? connection.turn : null
  const runningScene = useProjectCanvasStore(state => background && state.canvases.find(c => c.id === background.canvasId)?.name)
  // Hermes has a shared project history. A question in another scene's live turn
  // must not be answered with the visible scene as its tool target.
  const backgroundThread = !!background
  const nextSkill = useNextMessageSkill(skillScopeKey)
  const { selection, skillId, selectSkill, consumeSelection } = nextSkill
  const [preview, setPreview] = React.useState<ConversationThread | null>(null)
  const fileDrop = useAssistantFileDrop(files.addFiles, roleReady && conversationsReady && !!activeThreadId && !resetting, roleId, activeThreadId,
    () => { setPreview(null); if (collapsed) setCollapsed(false) })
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
    else if (isCanvasLogoutClient(agent) && !readConnection().turn) verifyCanvasLogin(agent)
    else if (!readConnection().turn) void options.refresh()
  }
  const clientSetup = useCanvasClientSetup(native, async (client, _verify, accountChanged, path, retry) => {
    if (accountChanged) options.invalidateAccount(client, path && !!path.resolved)
    if (path || client !== agent || (!accountChanged && readConnection().turn)) return
    if (doubao) return refreshAccount()
    const checked = await options.refresh(true, retry)
    if (!checked || checked.installed && !checked.emptyCatalog) return !!checked?.loggedIn
  })
  const signingOut = isCanvasLogoutClient(agent) && clientSetup.clients[agent]?.signingOut
  const zcodeSetup = agent === 'zcode' ? clientSetup.clients.zcode : undefined
  const showZCodeSetup = agent === 'zcode' && !options.runtime?.installed && (
    zcodeSetup?.progress || zcodeSetup?.error || clientSetup.errors.zcode?.action === 'setup' || (zcodeSetup?.installed && options.refreshing))
  const preferredModel = apiMode ? preferences.directModel : preferences.hermesModel
  const hermesOptions = useHermesCanvasModel(!native, preferredModel, !collapsed && !connection.turn, apiMode)
  const hermesRuntime = useHermesCanvasRuntime(!native && !apiMode)
  const selectedModel = preferences.modelsByAgent[agent] || options.runtime?.models.find(model => model.isDefault && !model.unavailableReason)?.id || options.runtime?.models.find(model => !model.unavailableReason)?.id || ''
  const selectedModelInfo = options.runtime?.models.find(model => model.id === selectedModel)
  const reasoningEffort = nativeCanvasReasoning(selectedModelInfo, preferences.effortsByAgent[agent]?.[selectedModel]).value
  const invalidEffort = !!selectedModelInfo && !!reasoningEffort && !selectedModelInfo.reasoningEfforts?.includes(reasoningEffort)
  const contextWindow = preferences.contextsByAgent[agent]?.[selectedModel]
  const invalidContext = !!selectedModelInfo && contextWindow !== undefined && !selectedModelInfo.contextWindow?.options.includes(contextWindow)
  const modelAvailable = !!selectedModelInfo && !selectedModelInfo.unavailableReason && !options.runtime?.previousModelsOnly
  const missingSkills = !!skillId && !options.skills.some(skill => skill.id === skillId)
  const nativeReady = !signingOut && !!options.runtime?.installed && options.runtime.loggedIn && modelAvailable && !invalidEffort && !invalidContext && !missingSkills && !options.loading && !options.importing && !options.deleting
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
  const draftFiles = floating && !files.blocked && files.availableCount ? files.snapshot() : []
  const draftDocument = draftFiles.find(file => file.source?.projectId === projectId &&
    file.source.canvasId === canvasId && isCanvasPromptDocument(file))?.source?.nodeId
  React.useLayoutEffect(() => { onDraftDocument?.(draftDocument) }, [onDraftDocument, draftDocument])
  const scriptRequest = petReady ? scriptTurn(visibleMessages, lastUserIndex, projectId, canvasId, busy) : undefined
  usePetScriptTurn(scriptRequest, onScriptTurn)
  const relayWork = React.useCallback((phase: PetWorkPhase, cue?: PetWorkCue) => {
    onPetWork?.(phase, cue, taskPin)
  }, [onPetWork, taskPin])
  const delivery = usePetDelivery({
    enabled: petReady, scope: queueScope, busy, collapsed, floating: !!floating, onWork: relayWork,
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
      setPendingAppend({ scope: skillScopeKey, prompt: continuation.prompt, source: continuation.source })
    } else {
      setPendingAppend(undefined)
      if (!alreadyAdded) setDraft(continuation.prompt)
    }
    requestAnimationFrame(() => {
      if (getActiveConversationId('generation') === activeThreadId) composerRef.current?.querySelector('textarea')?.focus()
    })
  }, [continuation, inputDisabled, activeThreadId, doubao, switchingDoubaoAccount, getDraft, setDraft, skillScopeKey, files.attachments.length, skillId])
  const paused = inputDisabled || !hermesRuntime.ready || (native ? !nativeReady : !hermesOptions.ready || missingSkills || options.importing || !!options.deleting) ||
    (doubao && (!doubaoAccount || switchingDoubaoAccount))
  const nativeStatus = runtimeStatus || (agent === 'doubao' && clientSetup.connectingDoubao ? chatText('正在连接豆包…', 'Connecting to Doubao…')
    : !options.runtime ? chatText('本机 {1} 尚未就绪', 'Local {1} is not ready', agentName) : !options.runtime.installed ? chatText('未检测到本机 {1}', '{1} was not detected on this device', agentName)
    : !options.runtime.loggedIn ? agent === 'doubao' ? chatText('豆包本机连接尚未就绪', 'Local Doubao connection is not ready')
      : agent === 'zcode' ? chatText('请在 ZCode 设置中添加可用的 API 模型，再验证连接。', 'Add an API model in ZCode settings, then verify the connection.') : chatText('请先登录本机 {1}', 'Sign in to {1} on this device first', agentName)
    : !modelAvailable ? options.unavailableStatus || chatText('请选择可用模型', 'Select an available model') : chatText('本机 {1} 已连接', 'Local {1} connected', agentName))
  const nativeError = options.error || options.runtime?.message || selectedModelInfo?.unavailableReason
    || (invalidEffort ? chatText('之前选择的推理档位已不可用，请重新选择或重置；不会自动换档。', 'The previous reasoning level is unavailable. Choose another or reset it. It won’t change automatically.') : '')
    || (invalidContext ? chatText('之前选择的上下文档位已不可用，请在模型设置中重新选择或恢复自动。', 'The previous context size is unavailable. Open model settings to choose another or restore Auto.') : '')
    || (missingSkills ? chatText('有已选择的 Skill 不可用，请移除后重选。', 'A selected skill is unavailable. Remove it and choose again.') : '')

  const { showScrollToBottom, scrollToBottom } = useChatAutoScroll({ scrollRef, disabled: collapsed,
    contextKey: JSON.stringify([owner, activeThreadId, preview?.id, !!floating]) })
  const onDirectSubmit = React.useCallback(() => {
    setPreview(null)
    scrollToBottom()
  }, [scrollToBottom])
  React.useEffect(() => { onCollapsedChange?.(dockClosed) }, [dockClosed, onCollapsedChange])
  const reactToChat = floating?.react
  const lastStatus = visibleMessages.at(-1)?.status
  React.useLayoutEffect(() => {
    reactToChat?.(busy ? 'thinking' : hasDraft ? 'writing' : lastStatus === 'error' ? 'puzzled' : lastStatus === 'done' ? 'happy' : 'listening')
  }, [reactToChat, busy, hasDraft, lastStatus])
  const floatingActor = floating?.actor
  React.useLayoutEffect(() => { if (floatingActor) setPreview(null) }, [floatingActor])
  React.useLayoutEffect(() => {
    setPreview(null)
    if (projectId && canvasId && conversationsReady) switchCanvasAssistantRole(roleId)
  }, [projectId, canvasId, roleId, conversationsReady])
  React.useLayoutEffect(() => { setQueueError('') }, [queueScope])
  const pickAgent = usePetAgentNavigation({ projectId, canvasId, roleId, threadId: activeThreadId, scrollRef, updatePreferences,
    active: !collapsed && !preview && !resetting && conversationsReady && roleReady, floating: !!floating,
    doubaoAccount: switchingDoubaoAccount ? undefined : doubaoAccount, switchingDoubaoAccount, currentAccount })

  const { submit, canSendQueued } = useCanvasMessageSubmit({
    prepareReferenceRelease,
    projectId, canvasId, roleId, activeThreadId, paused, native, apiMode, agent, selectedModel, reasoningEffort, contextWindow,
    hermesModel: hermesOptions.choice, availableSkills: options.skills, nextSkill, files, currentAccount,
    canUseRuntime: hermesRuntime.canSend,
    readConnection, getDraft, setDraft, onDirectSubmit, setQueueError, trackPetTurn,
  })

  const sendDraft = (text: string) => {
    if (paused || files.blocked || (!text.trim() && !files.availableCount)) return
    setQueueError('')
    const history = conversationContext(useGenerationCanvasStore.getState().generationAiMessages, text,
      apiMode ? hermesOptions.choice?.vendorKey : undefined)
    const { independent, notice, operationCanvasId } = conversationScope({ text, canvasId, history, fresh: !!files.availableCount,
      previousCanvasId: useProjectCanvasStore.getState().previousCanvasId,
      linked: !!reference, hasSelection: !!reference || !!canvasSelection().length })
    if (notice) { setQueueError(notice); return }
    const chat = !!independent
    const explicitNodes = chat || operationCanvasId ? undefined
      : promptSelection(text, useGenerationCanvasStore.getState().nodes, canvasSelection())
    const linked = chat || operationCanvasId || explicitNodes ? undefined : reference
    const pinnedNodeId = linked?.nodeId
    const pinnedWireSide = linked?.wireSide
    const pinnedReferenceId = linked?.referenceId
    const selectedNodeIds = chat || operationCanvasId ? [] : linked ? petNodeSelection(linked, { projectId, canvasId }, useGenerationCanvasStore.getState()) : explicitNodes ?? canvasSelection()
    if (!selectedNodeIds) { setQueueError(chatText('引用的节点已经移除，请重新选择。', 'The referenced node was removed. Select another.')); return }
    const target = { pinnedNodeId, pinnedWireSide, pinnedReferenceId, selectedNodeIds, operationCanvasId, ...(chat && { independent: true as const }) }
    if (!readConnection().turn && !queue.rows.length) {
      submit(text, undefined, true, undefined, undefined, target)
      return
    }
    try {
      const attachments = sanitizeCanvasAttachments(files.snapshot())
      if (doubaoChatAttachmentError(native ? agent : undefined, attachments, text)) return
      const prior = queue.rows.at(-1)
      const skill = messageWritingSkill(text, options.skills, skillId, chat || operationCanvasId ? [] : prior ? [...history.slice(-1), { role: 'user', content: prior.text }] : history)
      queue.enqueue(text.trim() ? text : '请查看这些附件。', { attachments,
        ...(skill ? { nativeSkill: { id: skill.id, name: canvasSkillName(skill) } } : {}),
        ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }), ...target },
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
      const target = taskPin ? { pinnedNodeId: taskPin.nodeId, pinnedWireSide: taskPin.wireSide,
        pinnedReferenceId: taskPin.referenceId, selectedNodeIds: [taskPin.nodeId] }
        : { selectedNodeIds: canvasSelection() }
      if (readConnection().turn || queue.rows.length) {
        queue.enqueue(text, { ...(canvasChoice && { canvasChoice }),
          ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }),
          ...target },
          lastQuestionTime(useGenerationCanvasStore.getState().generationAiMessages.at(-1), canvasId))
      } else if (!submit(text, undefined, false, undefined, canvasChoice, target)) return false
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
  function queuedChoice(row: CanvasQueuedMessage) {
    const source = row.canvasChoice ? messagesById.get(row.canvasChoice.messageId) : visibleMessages.at(-1)
    return selectedCanvasChoice(source, row.text, row.canvasChoice)
  }
  function discardQueuedMessage(id: string) {
    const row = readCanvasMessageQueue(projectId, roleId, activeThreadId).find(item => item.id === id && item.canvasId === canvasId)
    if (!row || row.state === 'sending') return
    const selected = queuedChoice(row)
    queue.remove(id)
    if (!selected?.writingSkillPicker) return
    // Until the queued choice is actually sent, let the user return to the original card.
    const { messageId, questionId, optionId } = selected.choice
    updateRoleConversationMessages('generation', roleId, activeThreadId, current => current.map(message => message.id === messageId ? {
      ...message, canvasActivity: message.canvasActivity?.map(activity => activity.question?.id === questionId && activity.question.answer === optionId
        ? { ...activity, question: { ...activity.question, answer: undefined } } : activity),
    } : message), projectId)
  }
  const queuedSteerError = (row: CanvasQueuedMessage, turn = connection.turn) => {
    if (!native && row.text.length > 20_000) return chatText('这条补充较长，将在本轮结束后完整发送', 'This follow-up is long. It will be sent in full after this reply.')
    if (row.canvasChoice) return chatText('选项将在本轮结束后作为新消息发送', 'Your selection will be sent as a new message after this reply.')
    if (Object.keys(parseShotBlockingModelChoice(row.text)).length) return chatText('站位模型选择将在本轮结束后作为新消息发送', 'Your blocking model selection will be sent after this reply.')
    const canvas = useGenerationCanvasStore.getState()
    const question = canvas.generationAiMessages.at(-1)?.canvasActivity?.filter(activity => activity.question).at(-1)?.question
    if (question && !question.answer) return chatText('对这个问题的补充会在本轮结束后发送', 'This follow-up will be sent after the current reply.')
    if (!turn?.assetFeedback && canvasAssetFeedback(row.text, canvas.nodes, row.selectedNodeIds ?? canvas.selectedNodeIds, canvasId, question)) return chatText('资产提示词咨询会在本轮结束后单独处理', 'This asset prompt question will be handled separately after this reply.')
    if (!native && turn && (row.hermesModel?.vendorKey !== turn.hermesModel?.vendorKey || row.hermesModel?.modelKey !== turn.hermesModel?.modelKey ||
      row.hermesModel?.reasoningEffort !== turn.hermesModel?.reasoningEffort)) return chatText('这条消息的模型或档位与当前轮不同，请等本轮结束后按原配置发送', 'This message uses another model or setting. Wait for this reply to finish, then send with its original settings.')
    return native && turn && (row.model !== turn.model || row.reasoningEffort !== turn.reasoningEffort || row.contextWindow !== turn.contextWindow)
      ? chatText('这条消息的模型或档位与当前轮不同，请等本轮结束后按原配置发送', 'This message uses another model or setting. Wait for this reply to finish, then send with its original settings.') : undefined
  }
  const needsFreshScope = (row: CanvasQueuedMessage, turn = connection.turn) => {
    if (row.attachmentAction) return false
    if (!turn || turn.scope !== queue.scope || !turn.stopForScopeChange) return false
    const canvas = useGenerationCanvasStore.getState()
    const history = canvas.generationAiMessages
    const question = history.at(-1)?.canvasActivity?.filter(activity => activity.question).at(-1)?.question
    const next = canvasAssetFeedback(row.text, canvas.nodes, row.selectedNodeIds ?? canvas.selectedNodeIds, canvasId, question, history, row.canvasChoice)
    if (turn.assetCard) {
      if (!next || next.mode === 'inspect' || next.mode === 'directions') return true
      if (next.mode !== turn.assetFeedback) return true
      const targets = feedbackCardCandidates(turn.assetCard.directory, next.requests, turn.assetCard.id)
      return targets.length !== 1 || targets[0].id !== turn.assetCard.id
    }
    return next?.mode === 'cardDraft' || next?.mode === 'cardWrite' || next?.mode === 'cardGenerate' ||
      !!(turn.assetFeedbackNodeId && next?.target && turn.assetFeedbackNodeId !== next.target.id)
  }
  const queueAction = (row: CanvasQueuedMessage, target = currentTarget) => {
    const turn = connection.turn
    if (!turn) return {}
    if (turn.operationCanvasId || row.operationCanvasId || previousOperation(row.text))
      return { reason: chatText('跨画布任务将在当前回复结束后单独核对目标画布', 'The target canvas will be checked separately after this reply.') }
    if (turn.assetFeedback === 'independent' || row.independent ||
        !row.canvasChoice && !row.attachmentAction && independentTask({ text: row.text, canvasId, history: [] }))
      return { reason: chatText('独立任务将在当前回复结束后单独发送', 'This independent task will be sent separately after this reply.') }
    if (canvasImageRequest(row.text) || explicitImageContinuation(row.text))
      return { reason: chatText('本轮结束后将单独核对目标图片和操作范围', 'The target image and scope will be checked separately after this reply.') }
    if (!row.attachments?.length && !row.attachmentAction && canvasScriptRequest(row.text))
      return { reason: t('generationCommon.scriptScene.waiting') }
    // Asset-card turns have a separately verified card target. Ignore incidental
    // background selection, while preserving the pin, file and Skill guards.
    const reason = queuedInputError(row, turn.assetCard ? undefined : turn.turnSelection, target ?? undefined)
    if (reason && !turn.assetCard) return { reason }
    if (needsFreshScope(row, turn)) return { fresh: true }
    return { reason: reason || queuedSteerError(row, turn) }
  }
  const sendQueued = async (id: string, expectedRestart?: boolean) => {
    if (paused || preview) return
    const { turn, steer, steerMode } = readConnection()
    if (turn !== connection.turn || steerMode !== connection.steerMode || steer !== connection.steer) return
    if (turn && (!steer || turn.scope !== queue.scope)) return
    const existing = queue.rows.find(row => row.id === id)
    if (!existing || existing.attachmentError) return
    // Recheck the live node even if a store edit has not rendered yet.
    const { fresh: restart, reason } = queueAction(existing, readTarget(useGenerationCanvasStore.getState()))
    if (reason || restart !== expectedRestart) return
    const row = queue.claim(id)
    if (!row) return
    if (!turn || (restart && turn.stopForScopeChange)) {
      try {
        if (turn) await turn.stopForScopeChange!()
        if ((turn && !canSendQueued(row)) || !submit(row.text, row)) throw new Error(chatText('消息仍在队列中。请先处理最新问题，或核对原画布和助手连接后重试。', 'Your message is still queued. Answer the latest question or check the original canvas and assistant connection before retrying.'))
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        queue.hold(reason, row.id)
        setQueueError(reason)
        pauseChatQueue(projectId, roleId, activeThreadId, reason)
      }
      return
    }
    try {
      const commit = turn.prepareFollowup(row, steerMode === 'interrupt')
      await steer!(row.id, row.text)
      commit()
      queue.remove(row.id)
    }
    catch (error) {
      queue.hold(chatText('补充发送未确认：{1}。请核对后再重试。', 'Follow-up not confirmed: {1}. Check before retrying.', error instanceof Error ? error.message : String(error)), row.id)
      pauseChatQueue(projectId, roleId, activeThreadId, chatText('补充发送未确认，队列已暂停。', 'Follow-up not confirmed. Queue paused.'))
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
  const shotKey = shotRequest && JSON.stringify([skillScopeKey, canvasId, shotRequest.messageId, shotRequest.question.id])
  const controls = useShotBlockingControls(!collapsed || delivery.present ? shotKey : undefined)
  const shotPicker = shotRequest && <ShotBlockingQuestion key={shotKey} controls={controls}
    spec={shotRequest.spec} before={shotRequest.before} after={shotRequest.after} disabled={paused || queuedShotChoice}
    onChoose={chooseShotModel} onLater={!shotRequest.after.length && !shotRequest.question.answer && shotRequest.question.options.some(o => o.id === 'later')
      ? () => answerQuestion(shotRequest.messageId, shotRequest.question.id, 'later') : undefined}/>
  const showReply = (message: WorkbenchAiMessage, index: number, compact = false) => (
    <CanvasAssistantMessage key={message.id} projectId={projectId} canvasId={canvasId} compact={compact}
      roleId={roleId} threadId={!preview && conversationsReady && roleReady && !resetting ? activeThreadId : undefined}
      request={visibleMessages[index - 1]?.canvasRequest}
      message={!native && message.status === 'error' && message.content.trim() === 'RUNTIME_DOWNLOAD_REQUIRED'
        ? { ...message, content: t('portableRuntime.canvasPreviousError') } : message}
      questionLast={!!floating && questions.some(q => q.message === message)}
      pendingLabel={message.status === 'pending' || message.status === 'streaming' ? pendingLabel : undefined}
      attachmentReply={!!visibleMessages[index - 1]?.attachments?.length}
      onRetry={canRetry && visibleMessages[index - 1]?.role === 'user' ? retryReply : undefined}
      onQuestionReply={canAnswer && index > lastUserIndex ? answerQuestion : undefined}
      activeShotQuestionId={shotRequest?.messageId === message.id ? shotRequest.question.id : undefined}
      onQuestionFreeText={!compact && canAnswer && index > lastUserIndex ? focusComposer : undefined} />
  )
  function resumePet() {
    if (!collapsed) focusComposer()
    else if (petActor?.isConnected && onPetOpen) onPetOpen(petActor)
    else setCollapsed(false)
  }

  function renderDelivery() {
    if (!delivery.present || !petActor?.isConnected || !tail) return null
    if (delivery.minimized) return <PetPendingChoice actor={petActor} restore={delivery.restore}
      count={questions.length === 1 && !shotPicker ? questions[0].question.options.length : undefined} />
    // A compact ticket must never cover a fee notice, a failed step or a
    // specialized model picker that needs the complete message controls.
    const single = !shotPicker && canAnswer && !queueError && questions.length === 1 &&
      !questions[0].message.canvasActivity?.some(a => a.kind === 'notice' || a.status === 'error' || isCanvasWritingQuestion(a)) ? questions[0] : undefined
    return <PetReply key={choiceKey ?? tail.id} actor={petActor} phase={delivery.phase} close={delivery.close}
      open={resumePet} expand={() => setCollapsed(false)} restored={delivery.restored || !collapsed}
      surface={floating ? 'chat' : collapsed ? 'canvas' : 'sidebar'}
      choice={single && { question: single.question, choose: id => answerQuestion(single.message.id, single.question.id, id) }}
      copyText={delivery.phase === 'done' && !shotPicker && !tail.canvasActivity?.some(isCanvasWritingQuestion)
        ? canvasToolReply(tail.content, false).text : undefined}>
      {shotPicker}
      {questions.length ? [...new Set(questions.map(q => q.message))].map(row => showReply(row, visibleMessages.indexOf(row), true))
        : !shotPicker && showReply(tail, visibleMessages.length - 1, true)}
      {queueError && <p className="canvas-assistant__native-error" role="alert">{queueError}</p>}
    </PetReply>
  }
  const actionFiles = collapsed ? [] : floating ? draftFiles : files.blocked ? [] : files.snapshot()
  const attachmentError = React.useSyncExternalStore(subscribeDraft, () => doubaoChatAttachmentError(native ? agent : undefined, actionFiles, getDraft()))
  if (collapsed && pet) return renderDelivery()
  if (collapsed) return <aside className="generation-canvas-v2-assistant" data-collapsed="true" {...fileDrop}>
    <WorkbenchButton className="generation-canvas-v2-assistant__launcher" onClick={() => setCollapsed(false)}><OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" /></WorkbenchButton>
  </aside>

  const closeChat = () => {
    petChat?.close()
    if (floating) floating.actor.focus({ preventScroll: true })
    else setCollapsed(true)
  }
  const pin = files.availableCount ? undefined : reference?.nodeId
  const documentReceived = floating && (actionFiles.some(isCanvasPromptDocument) ||
    pin && isScriptDocumentNode(useGenerationCanvasStore.getState().nodes.find(n => n.id === pin)))
  const sendAction = (label: string, request?: AttachmentRequest) => {
    if (paused || files.blocked || preview || getDesktopActiveProjectId() !== projectId ||
      getActiveConversationId('generation') !== activeThreadId || getCanvasAssistantRole() !== roleId ||
      useProjectCanvasStore.getState().activeCanvasId !== canvasId) return
    setQueueError('')
    try {
      if (pin && !petNodeSelection(reference, { projectId, canvasId }, useGenerationCanvasStore.getState()))
        throw new Error(chatText('引用的节点已经移除，请重新选择。', 'The referenced node was removed. Select another.'))
      // A shortcut owns just its inputs. It never borrows a draft, the next
      // message's Skill, an unrelated selection or the previous script.
      const target = { ...request, selectedNodeIds: pin ? [pin] : [], pinnedNodeId: pin,
        pinnedWireSide: pin ? reference?.wireSide : undefined, pinnedReferenceId: pin ? reference?.referenceId : undefined }
      if (readConnection().turn || queue.rows.length) {
        const attachments = sanitizeCanvasAttachments(request?.attachments)
        const reason = doubaoChatAttachmentError(native ? agent : undefined, attachments, label)
        if (reason) throw new Error(reason)
        queue.enqueue(label, { ...target, attachments,
          ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }) },
          lastQuestionTime(useGenerationCanvasStore.getState().generationAiMessages.at(-1), canvasId))
        files.consume(attachments)
      } else if (!submit(label, undefined, false, undefined, undefined, target)) return
    } catch (error) { setQueueError(error instanceof Error ? error.message : String(error)) }
  }
  const en = i18n.language.startsWith('en')
  const chooseIdea = (idea: PetNodeIdea) => {
    const instruction = {
      inspect: en ? 'Review the referenced node. Suggest specific improvements without editing it.' : '请评估所引用节点的表达效果与潜在问题，给出具体修改建议，仅在聊天中回复。',
      improve: en ? 'Refine the referenced prompt without changing its intent. Return the full draft in chat.' : '请保留引用节点原词的创作意图、参数和约束，消除歧义和重复，仅在聊天中交付完整优化稿。',
      next: en ? 'Propose three distinct next steps for this node without editing it.' : '请结合所引用节点的内容，给出三种不同的后续创作方向和各自适用的场景，不改动画布。',
    }
    sendAction(instruction[idea])
  }
  const nativeMessage = showZCodeSetup ? '' : nativeError || (!options.loading && options.runtime && (
    !options.runtime.installed || !options.runtime.loggedIn || !modelAvailable) ? nativeStatus : '')
  const needsSetup = clientSetup.available && !!options.runtime && !options.runtime.loggedIn && !options.error
  const nativeNotice = native && <NativeCanvasNotice key={agent} message={nativeMessage} pet={!!floating}
    setup={needsSetup && !options.runtime?.emptyCatalog} onRetryModels={options.modelReadFailed ? refreshModels : undefined}
    disabled={busy || options.refreshing || options.importing || !!options.deleting}>
    <CanvasClientSetupActions client={agent} setup={clientSetup} onRefresh={refreshModels}
      checking={options.refreshing} showVersion={!floating} inComposer installed={options.runtime?.installed}
      signedIn={options.runtime?.loggedIn} emptyCatalog={options.runtime?.emptyCatalog} />
  </NativeCanvasNotice>
  const hermesMessage = hermesOptions.error || (hermesOptions.data && !hermesOptions.choice
    ? apiMode ? hermesOptions.data.choices.some(row => row.available) ? chatText('请选择可用的 Dopi API 模型。', 'Select an available Dopi API model.') : chatText('请在「模型与服务」中配置文本 API，或切换到已连接的智能体。', 'Set up a text API in Models & services or switch to a connected agent.')
      : t('generationCommon.workspace.chooseChatModel') : '')
  const panel = <aside className={floating ? 'canvas-assistant pet-dialog__surface' : 'generation-canvas-v2-assistant canvas-assistant'} data-collapsed="false" data-has-draft={hasDraft} aria-label={native ? chatText('本机智能体画布助手', 'Local canvas assistant') : apiMode ? chatText('Dopi API 画布助手', 'Dopi API canvas assistant') : chatText('Hermes 画布助手', 'Hermes canvas assistant')} {...fileDrop}>
    {floating ? <PetDialogTitle current={native ? agent : apiMode ? 'direct' : 'hermes'} disabled={options.importing || !!options.deleting}
      doubaoAccount={accountSwitch.pickerAccount} onPick={pickAgent}
      phase={delivery.phase === 'done' ? 'idle' : delivery.phase}
      cue={busy && !choiceKey && scriptRequest?.taskId ? 'script' : delivery.cue} onClose={closeChat}
      onChoices={choiceKey ? () => { delivery.restore(); scrollToBottom() } : undefined} onExpand={() => setCollapsed(false)} /> : <CanvasAssistantHeader disabled={options.importing || !!options.deleting}
      portrait={pet && <PetPortrait busy={busy} writing={hasDraft} answered={visibleMessages.at(-1)?.status === 'done'} />}
      doubaoAccount={doubaoAccount} doubaoAccountSwitching={switchingDoubaoAccount}
      projectId={projectId} roleId={roleId} mode={preferences.mode} agent={agent} onModeChange={mode => updatePreferences({ mode })}
      accountActions={native && <CanvasAccountAction key={agent} agent={agent} setup={clientSetup} picker
        signedIn={!!options.runtime?.loggedIn} busy={!!connection.turn} checking={options.loading || options.refreshing} />}
      connectionSettings={native ? <CanvasConnectionSettings agent={agent} name={agentName} status={nativeStatus} loading={options.loading} refreshing={options.refreshing} checkingClients={clientSetup.checking}
        capabilityNote={options.runtime?.capabilityNote} setup={clientSetup} installed={options.runtime?.installed} signedIn={!!options.runtime?.loggedIn} busy={!!connection.turn}
        onRefresh={() => { void clientSetup.refresh(); refreshModels() }} /> : undefined}
      onAgentChange={agent => updatePreferences({ mode: 'native', agent })}
      onNewConversation={() => { selectSkill(''); startNewConversation('generation', doubaoAccount) }} onCollapse={closeChat} onPreviewHistory={setPreview} />}
    {accountSwitch.message ? <div className="canvas-assistant__archive-note">
      <span role="status">{accountSwitch.message}</span>
      {accountSwitch.retry && <button type="button" onClick={refreshAccount}>{chatText('重新同步账号', 'Sync account again')}</button>}
    </div> : null}
    {preview ? <div className="canvas-assistant__archive-note">{chatText('以前的聊天保留原样，仅供查看。', 'Earlier chats are preserved and read only.')}<button type="button" onClick={() => setPreview(null)}>{chatText('返回画布助手', 'Back to canvas assistant')}</button></div> : null}
    {!preview && pendingAppend?.scope === skillScopeKey && <section className="canvas-assistant__blocking-task" aria-label={t(pendingAppend.source ? 'creationAi.studio.writeScene' : 'creationAi.studio.resumeAssets')}>
      <div><strong>{t(pendingAppend.source ? 'creationAi.studio.writeScene' : 'creationAi.studio.resumeAssets')}</strong><small>{pendingAppend.source ? pendingAppend.prompt : t('creationAi.studio.appendHint')}</small></div>
      {pendingAppend.source ? <button type="button" disabled={paused || !!connection.turn} onClick={() => {
        // Existing text, attachments and skills belong to the user's separate draft.
        if (submit(pendingAppend.prompt, undefined, false, undefined, undefined, { selectedNodeIds: [] })) setPendingAppend(undefined)
      }}>{t('creationAi.studio.sendScene')}</button> : <button type="button" disabled={inputDisabled} onClick={() => {
        const draft = getDraft()
        setDraft(draft.trim() ? draft + '\n\n' + pendingAppend.prompt : pendingAppend.prompt)
        setPendingAppend(undefined)
        composerRef.current?.querySelector('textarea')?.focus()
      }}>{t('creationAi.studio.append')}</button>}
      <button type="button" onClick={() => setPendingAppend(undefined)}>{t('creationAi.studio.keepDraft')}</button>
    </section>}
    {blockingTask && !preview && <BlockingAssistantTaskCard task={blockingTask} assistant={native ? agentName : apiMode ? 'Dopi API' : 'Hermes'}
      disabled={paused || !!connection.turn} send={task => submit(task, undefined, false)} />}
    {floating && choiceKey && <div data-pet-choice-slot="" />}
    <div className="canvas-assistant__body">
    <div className="canvas-assistant__conversation">
    <div className="canvas-assistant__messages" ref={scrollRef}>
      {!preview && projectId ? <CanvasAssistantProductionStatus projectId={projectId} /> : null}
      {!visibleMessages.length && pet && !floating && !reference && !preview && !blockingTask &&
        <PetGreeting copy={pet} hasDraft={hasDraft} />}
      {!visibleMessages.length && !pet && !preview && !blockingTask &&
        <OxlycAILabel className="canvas-assistant__idle-mark" markSize={28} wordSize={19} suffixVariant="dot" />}
      {visibleMessages.map((message, index) => choiceForUser(message, index) ? null : message.role === 'user' ? <div key={message.id} className="canvas-assistant__user-turn">
        <UserMessageBubble content={attachmentRequestText(message.content, message.attachments)} attachments={message.attachments} />
        {message.nativeSkill ? <div className="canvas-assistant__message-skill" title={message.nativeSkill.status === 'provided' ? chatText('Skill规则已提供给本条请求', 'This request received the skill instructions') : chatText('本条消息附加的 Skill', 'Skill attached to this message')}>{chatText('本条 Skill · ', 'Skill · ')}{message.nativeSkill.name}{message.nativeSkill.status === 'provided' ? chatText(' · 已提供', ' · Provided') : ''}</div> : null}
      </div> : showReply(message, index))}
      {shotPicker}
    </div>
    <TextSelectionCopyMenu key={skillScopeKey + ':' + (preview?.id || '')} containerRef={scrollRef} />
    {showScrollToBottom ? <button type="button" className="canvas-assistant__latest" onClick={scrollToBottom} aria-label={chatText('回到最新消息', 'Jump to latest')}>{chatText('↓ 最新消息', '↓ Latest')}</button> : null}
    </div>
    <div className="canvas-assistant__writing-pane">
    {reference && !preview && <PetReference reference={reference} onObscured={floating && !choiceKey ? closeChat : undefined}
      release={() => { release(); setQueueError('') }} />}
    {!preview ? <CanvasAssistantQueue key={queue.scope} rows={queue.rows} busy={!!connection.turn} canSteer={canSteer}
      interrupt={canSteer && connection.steerMode === 'interrupt'} paused={paused} queueAction={queueAction}
      getChoice={queuedChoice}
      onSend={(id, fresh) => { void sendQueued(id, fresh) }} onDelete={discardQueuedMessage} onEditStart={queue.startEdit}
      onEdit={queue.edit} onEditCancel={queue.cancelEdit} /> : null}
    {background && !preview ? <div role="status" className="canvas-assistant__archive-note">{runningScene ? chatText('场次 {1}', 'Scene {1}', runningScene) : chatText('原会话', 'Original chat')}{chatText(' 的助手正在处理，新消息将排队。', ' is busy. New messages will be queued.')}</div> : null}
    {queueError || (!preview && attachmentError) ? <p className="canvas-assistant__native-error" role="alert">{queueError || attachmentError}</p> : null}
    {!preview && <ConversationStorageNotice key={projectId} projectId={projectId} en={en} />}
    {!preview && roleReady && conversationsReady && <CanvasAssistantScope projectId={projectId} canvasId={canvasId}
      directVendorKey={apiMode ? hermesOptions.choice?.vendorKey : undefined}
      messages={visibleMessages} turn={connection.turn} getDraft={getDraft} subscribe={subscribeDraft}
      linked={!!reference} fresh={!!files.availableCount} en={en} />}
    {!preview ? <CanvasDraftComposer formRef={composerRef} draftScope={skillScopeKey} subscribe={subscribeDraft} getDraft={getDraft} busy={busy} paused={paused || !!attachmentError} inputDisabled={inputDisabled} onDraftChange={setDraft} onSubmit={() => sendDraft(getDraft())}
      attachmentInput={files} attachmentScope={roleReady ? { projectId, canvasId } : undefined}
      suggestions={!attachmentError && !files.blocked && (pin || actionFiles.length > 0) && actionFiles.length === files.availableCount &&
        <CanvasAttachmentActions key={JSON.stringify([skillScopeKey, pin, ...actionFiles.map(file => file.id)])}
          projectId={projectId} canvasId={canvasId} en={en} disabled={paused || !activeThreadId}
          files={actionFiles} pin={pin} send={sendAction} skills={options.skills} error={options.error}
          importing={options.importing} importSkill={options.importSkill}
          fallback={(preparing, reviewVideo) => pin && <PetNodeIdeas id={pin} disabled={paused || preparing}
            pick={idea => idea === 'inspect' && reviewVideo ? reviewVideo() : chooseIdea(idea)} />} />}
      placeholder={taskPin?.wireSide ? t('generationCommon.scriptDocument.linked') :
        documentReceived ? t('generationCommon.scriptDocument.received') :
        pet?.placeholder ?? (native ? chatText('和 {1} 对话，或让它处理当前画布…', 'Chat with {1} or ask it to work on this canvas…', agentName) : undefined)}
      hint={chatText('任务默认授权执行 · 消耗额度时会提示', 'Tasks run by default · You’ll be asked before spending credits')}
      onStop={() => { queue.hold(chatText('当前回复已停止，点击立即发送继续。', 'Reply stopped. Select Send now to continue.')); if (connection.turn?.scope === queue.scope) connection.turn.cancel() }}
      notice={native ? !floating && nativeNotice : <>
        {!apiMode && <HermesRuntimeNotice runtime={hermesRuntime} />}
        {hermesMessage && <p className="canvas-assistant__native-error" role="alert">{hermesMessage}</p>}
        {options.error && <p className="canvas-assistant__native-error" role="alert">{options.error}</p>}
      </>}
      controls={native ? <NativeCanvasControls key={agent} importer={options}
        notice={floating && nativeNotice} hideEmptyModel={needsSetup}
        models={options.runtime?.models || []} model={selectedModel} skills={options.skills} skillId={skillId}
        contextWindow={contextWindow} onContextWindowChange={value => {
          const contexts = { ...preferences.contextsByAgent[agent] }
          if (value === undefined) delete contexts[selectedModel]; else contexts[selectedModel] = value
          updatePreferences({ contextsByAgent: { ...preferences.contextsByAgent, [agent]: contexts } })
        }}
        reasoningEffort={reasoningEffort} onReasoningEffortChange={value => updatePreferences({ effortsByAgent: {
          ...preferences.effortsByAgent, [agent]: { ...preferences.effortsByAgent[agent], [selectedModel]: value },
        } })} onFocusInput={focusComposer}
        busy={busy} loading={options.loading} importing={options.importing}
        onOpenModels={() => options.checkOnOpen(refreshAccount)}
        deleting={options.deleting} onAddFiles={files.openFilePicker}
        onRenameSkill={options.renameSkill} onDeleteSkill={id => { const snapshot = selection; void options.deleteSkill(id).then(deleted => { if (deleted && snapshot.skillId === id) consumeSelection(snapshot) }) }}
        skillNotice={skillNotice.scopeKey === skillScopeKey && skillId ? skillNotice.text : ''}
        onModelChange={model => updatePreferences({ modelsByAgent: { ...preferences.modelsByAgent, [agent]: model } })}
        onSkillChange={id => { setSkillNotice({ scopeKey: skillScopeKey, text: '' }); selectSkill(id) }} />
        : <HermesCanvasControls direct={apiMode} options={hermesOptions} preferred={preferredModel} onChange={model => updatePreferences(apiMode ? { directModel: model } : { hermesModel: model })}
          skills={options.skills} skillId={skillId} importing={options.importing} importer={options}
          deleting={options.deleting} onRenameSkill={options.renameSkill} onDeleteSkill={id => { const snapshot = selection; void options.deleteSkill(id).then(deleted => { if (deleted && snapshot.skillId === id) consumeSelection(snapshot) }) }}
          onSkillChange={selectSkill}
          onFocusInput={() => composerRef.current?.querySelector('textarea')?.focus()}
          onAddFiles={files.openFilePicker} disabled={inputDisabled} />} /> : null}
    </div>
    </div>
  </aside>
  return <>
    {floating ? <PetDialog actor={floating.actor} close={closeChat} history={!!visibleMessages.length || !!blockingTask}
      hasAttachment={!!reference || files.attachments.length > 0} hasSkill={!!skillId}>{panel}</PetDialog> : panel}
    {choiceKey && renderDelivery()}
  </>
}
