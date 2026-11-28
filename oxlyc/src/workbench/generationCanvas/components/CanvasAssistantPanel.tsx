import { CanvasClientSetupActions } from '../../settings/CanvasClientSetupActions'
import { useCanvasClientSetup } from '../../settings/useCanvasClientSetup'
import React from 'react'
import { OxlycAILabel, WorkbenchButton } from '../../../design'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { sendGenerationCanvasAgentMessage } from '../agent/generationCanvasAgentClient'
import { sendNativeCanvasMessage } from '../agent/nativeCanvasClient'
import { nativeCanvasStatusLabel } from '../agent/nativeCanvasStatus'
import { nativeCanvasAgentNames } from '../agent/nativeCanvasAgents'
import { nativeCanvasReasoning } from '../agent/nativeCanvasReasoning'
import { useCanvasAssistantPreferences, useNextMessageSkill } from '../agent/canvasAssistantPreferences'
import { startCanvasAssistantTurn, updateCanvasAssistantTurn, useCanvasAssistantTurn } from '../agent/canvasAssistantTurn'
import { assistantSessionKey } from '../../ai/assistantRoles'
import { getActiveConversationId, getCanvasAssistantRole, getConversationsRevision, startNewConversation, switchCanvasAssistantRole,
  updateRoleConversationMessages, isProjectConversationReady, subscribeConversations } from '../../ai/conversationPersistence'
import type { ConversationThread } from '../../ai/conversationThreads'
import { UserMessageBubble } from '../../ai/AssistantMessageView'
import { TextSelectionCopyMenu } from '../../common/TextSelectionCopyMenu'
import { canvasReplySegment } from '../agent/canvasReplySegment'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { canvasAssetFeedback, fallbackDirectionQuestion } from '../agent/assetFeedback'
import { applyCanvasChatActivity, settleCanvasChatActivities } from '../agent/canvasChatMessages'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'
import { CanvasAssistantProductionStatus } from '../../production/CanvasAssistantProductionStatus'
import { useChatAutoScroll } from '../../ai/useChatAutoScroll'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { CanvasAssistantComposer } from './CanvasAssistantComposer'
import { CanvasAssistantHeader } from './CanvasAssistantHeader'
import { CanvasConnectionSettings } from './CanvasConnectionSettings'
import { NativeCanvasControls } from './NativeCanvasControls'
import { HermesCanvasControls } from './HermesCanvasControls'
import { useHermesCanvasModel } from './useHermesCanvasModel'
import { useNativeCanvasOptions } from './useNativeCanvasOptions'
import { useNativeCanvasAttachments } from './useNativeCanvasAttachments'
import { sanitizeCanvasAttachments } from '../../../../electron/shared/canvasAttachments'
import { useCanvasAssistantQueue } from './useCanvasAssistantQueue'
import { CanvasAssistantQueue } from './CanvasAssistantQueue'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { LEGACY_NATIVE_CANVAS_SKILL_IDS, type NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import { FIXATION_PLANNING_EVENT, buildFixationPlanningMessage, type FixationPlanningRequest } from '../agent/fixationLauncher'
import '../styles/canvasAssistant.css'

// Retained for the legacy timeline's type contract.
export type ApproveCallRequest = { toolCallId: string; overrides?: Record<string, unknown> }
type Approval = { id: string; kind: 'command' | 'file' | 'canvas'; description: string; confirm: (approved: boolean) => Promise<void> }

export default function CanvasAssistantPanel({ onCollapsedChange }: { onCollapsedChange?: (value: boolean) => void }): JSX.Element {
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
  const messages = useGenerationCanvasStore(state => state.generationAiMessages)
  const hermesDraft = useGenerationCanvasStore(state => state.generationAiDraft)
  const setHermesDraft = useGenerationCanvasStore(state => state.setGenerationAiDraft)
  const [nativeDrafts, setNativeDrafts] = React.useState<Record<string, string>>({})
  const nativeDraftKey = JSON.stringify([scopeKey, agent, getActiveConversationId('generation')])
  const draft = native ? nativeDrafts[nativeDraftKey] || '' : hermesDraft
  const setDraft = React.useCallback((value: string) => {
    if (native) setNativeDrafts(current => ({ ...current, [nativeDraftKey]: value }))
    else setHermesDraft(value)
  }, [native, nativeDraftKey, setHermesDraft])
  const collapsed = useGenerationCanvasStore(state => state.generationAiCollapsed)
  const setCollapsed = useGenerationCanvasStore(state => state.setGenerationAiCollapsed)
  const connection = useCanvasAssistantTurn()
  const [skillNotice, setSkillNotice] = React.useState({ scopeKey: '', text: '' })
  const [queueError, setQueueError] = React.useState('')
  const mounted = React.useRef(true)
  const owner = scopeKey + ':' + roleId
  const ownerRef = React.useRef(owner)
  ownerRef.current = owner
  const skillScopeKey = JSON.stringify([owner, getActiveConversationId('generation')])
  const files = useNativeCanvasAttachments(roleReady, skillScopeKey, projectId, canvasId)
  const queue = useCanvasAssistantQueue(projectId, canvasId, roleId, getActiveConversationId('generation') || '')
  const { scope: queueScope, remove: removeQueued, hold: holdQueued } = queue
  const busy = !!connection.turn && connection.turn.scope === queueScope
  const runtimeStatus = busy ? connection.status : ''
  const canSteer = busy && !!connection.steer
  const background = connection.turn?.projectId === projectId && !busy ? connection.turn : null
  const runningScene = useProjectCanvasStore(state => background && state.canvases.find(c => c.id === background.canvasId)?.name)
  // Hermes has a shared project history. A question in another scene's live turn
  // must not be answered with the visible scene as its tool target.
  const backgroundThread = background?.roleId === roleId && background.threadId === getActiveConversationId('generation')
  const { selection, skillId, selectSkill, consumeSelection } = useNextMessageSkill(skillScopeKey)
  const [preview, setPreview] = React.useState<ConversationThread | null>(null)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const composerRef = React.useRef<HTMLFormElement>(null)
  const visibleMessages = preview?.messages || (roleReady ? messages : [])
  const options = useNativeCanvasOptions(native, agent, busy)
  const clientSetup = useCanvasClientSetup(native, client => {
    if (client === agent && !useCanvasAssistantTurn.getState().turn) void options.refresh()
  })
  const hermesOptions = useHermesCanvasModel(!native, preferences.hermesModel)
  const selectedModel = preferences.modelsByAgent[agent] || options.runtime?.models.find(model => model.isDefault && !model.unavailableReason)?.id || options.runtime?.models.find(model => !model.unavailableReason)?.id || ''
  const selectedModelInfo = options.runtime?.models.find(model => model.id === selectedModel)
  const reasoningEffort = nativeCanvasReasoning(selectedModelInfo, preferences.effortsByAgent[agent]?.[selectedModel]).value
  const invalidEffort = !!selectedModelInfo && !!reasoningEffort && !selectedModelInfo.reasoningEfforts?.includes(reasoningEffort)
  const contextWindow = preferences.contextsByAgent[agent]?.[selectedModel]
  const invalidContext = !!selectedModelInfo && contextWindow !== undefined && !selectedModelInfo.contextWindow?.options.includes(contextWindow)
  const modelAvailable = !!selectedModelInfo && !selectedModelInfo.unavailableReason
  const missingSkills = !!skillId && !options.skills.some(skill => skill.id === skillId)
  const nativeReady = !!options.runtime?.installed && options.runtime.loggedIn && modelAvailable && !invalidEffort && !invalidContext && !missingSkills && !options.loading && !options.importing && !options.deleting
  const inputDisabled = resetting || !conversationsReady || !projectId || !canvasId || !roleReady
  const paused = inputDisabled || (native ? !nativeReady : !hermesOptions.ready || missingSkills || options.importing || !!options.deleting)
  const nativeStatus = runtimeStatus || (!options.runtime ? `本机 ${agentName} 尚未就绪` : !options.runtime.installed ? `未检测到本机 ${agentName}`
    : !options.runtime.loggedIn ? `请先登录本机 ${agentName}` : !modelAvailable ? '请选择可用模型' : `本机 ${agentName} 已连接`)
  const nativeError = options.error || options.runtime?.message || selectedModelInfo?.unavailableReason
    || (invalidEffort ? '之前选择的推理档位已不可用，请重新选择或重置；不会自动换档。' : '')
    || (invalidContext ? '之前选择的上下文档位已不可用，请在模型设置中重新选择或恢复自动。' : '')
    || (missingSkills ? '有已选择的 Skill 不可用，请移除后重选。' : '')

  const { showScrollToBottom, scrollToBottom } = useChatAutoScroll({ scrollRef, messages: visibleMessages, contextKey: owner + ':' + getActiveConversationId('generation') + ':' + (preview?.id || ''), disabled: collapsed })
  React.useEffect(() => { onCollapsedChange?.(collapsed) }, [collapsed, onCollapsedChange])
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  React.useLayoutEffect(() => {
    setPreview(null); setQueueError('')
    if (projectId && canvasId && conversationsReady) switchCanvasAssistantRole(roleId)
  }, [projectId, canvasId, roleId, conversationsReady])

  const submit = React.useCallback((text: string, queued?: CanvasQueuedMessage, fromDraft = true) => {
    if (useCanvasAssistantTurn.getState().turn || paused || (fromDraft && !queued && files.blocked)) return false
    if (getDesktopActiveProjectId() !== projectId || useProjectCanvasStore.getState().activeCanvasId !== canvasId || getCanvasAssistantRole() !== roleId) return false
    let attachments: ReturnType<typeof sanitizeCanvasAttachments> = []
    try {
      if (queued?.nativeSkill && !LEGACY_NATIVE_CANVAS_SKILL_IDS.some(id => id === queued.nativeSkill!.id)
        && !options.skills.some(skill => skill.id === queued.nativeSkill!.id)) throw new Error('这条排队消息的 Skill 已删除或不可用。请删除这条消息，重新选择 Skill 后再发送；原文字和附件仍保留在队列中。')
      attachments = sanitizeCanvasAttachments(queued?.attachments ?? (fromDraft ? files.snapshot() : []))
      if (attachments.some(item => item.source && (item.source.projectId !== projectId || item.source.canvasId !== canvasId))) throw new Error('节点附件不属于当前画布，请重新添加。')
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      setQueueError(reason)
      if (queued) { holdQueued(reason, queued.id); return true }
      return false
    }
    if (!text.trim() && !attachments.length) return false
    text = text.trim() ? text : '请查看这些附件。'
    const threadId = getActiveConversationId('generation')
    if (!threadId) return false
    const canvas = useGenerationCanvasStore.getState()
    const selectedNodeIds = [...new Set([...(queued?.selectedNodeIds ?? canvas.selectedNodeIds),
      ...attachments.flatMap(item => item.source ? [item.source.nodeId] : [])])]
    const lastReply = canvas.generationAiMessages.at(-1)
    const lastQuestion = lastReply?.role === 'assistant' ? lastReply.canvasActivity?.filter(activity => activity.question).at(-1)?.question : undefined
    const feedback = canvasAssetFeedback(text, canvas.nodes, selectedNodeIds, canvasId, lastQuestion)
    let askedDirection = false
    let haveSource = false
    const snapshot = native ? null : { ...canvas.readDocumentSnapshot(), selectedNodeIds }
    const userId = crypto.randomUUID()
    let replyId = crypto.randomUUID(), fullContent = '', previousContent = ''
    let completionStatus: 'pending' | 'done' | 'error' | 'cancelled' = 'pending'
    const replyIds = new Set<string>([replyId])
    const selectedSkill = queued?.nativeSkill || (fromDraft ? options.skills.find(skill => skill.id === skillId) : undefined)
    const skillSnapshot = selection
    const update = (updater: Parameters<typeof updateRoleConversationMessages>[3]) => updateRoleConversationMessages('generation', roleId, threadId, updater, projectId)
    let cancelled = false, accepted = false
    let cancelProvider: (() => void) | undefined
    const turn = { projectId, canvasId, roleId, threadId, scope: queueScope, model: queued?.model ?? selectedModel, reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort,
      contextWindow: queued ? queued.contextWindow : contextWindow,
      hermesModel: queued?.hermesModel || hermesOptions.choice,
      cancel(reason?: string) {
        if (cancelled) return
        cancelled = true
        if (reason) update(current => current.map(message => message.id === replyId
          ? applyCanvasChatActivity(message, { id: 'stop-' + replyId, kind: 'notice', toolName: 'canvas.turn',
            label: '停止原因', message: reason, status: 'cancelled' }, { projectId, canvasId }) : message))
        updateCanvasAssistantTurn(turn, { status: '正在停止…', steer: null })
        cancelProvider?.()
      }, prepareFollowup(row: CanvasQueuedMessage) {
      const originalId = replyId, boundaryPrefix = fullContent, originalText = canvasReplySegment(fullContent, previousContent)
      return () => {
        const nextReplyId = crypto.randomUUID()
        update(current => current.flatMap(message => message.id !== originalId ? [message] : [
          { ...message, content: originalText, status: 'done' as const },
          { id: row.id, role: 'user' as const, content: row.text, createdAt: Date.now() },
          { id: nextReplyId, role: 'assistant' as const, content: canvasReplySegment(fullContent, boundaryPrefix), status: completionStatus, createdAt: Date.now() },
        ]))
        replyId = nextReplyId; previousContent = boundaryPrefix; replyIds.add(nextReplyId)
      }
    } }
    const finish = startCanvasAssistantTurn(turn, native ? `正在连接 ${agentName}…` : '')
    if (!finish) return false
    if (!queued && fromDraft) { files.reserve(attachments); setDraft('') }
    setPreview(null)
    update(current => [...current, { id: userId, role: 'user', content: text, createdAt: Date.now(),
      ...(attachments.length ? { attachments: attachments.map(item => ({ ...item, sizeBytes: item.sizeBytes || 0, status: 'ready' as const })) } : {}),
      ...(selectedSkill ? { nativeSkill: { id: selectedSkill.id, name: selectedSkill.name } } : {}) }, { id: replyId, role: 'assistant', content: '', status: 'pending', createdAt: Date.now() }])
    const onSteerReady = (steer: NativeCanvasSteer | null) => {
      if (!cancelled) updateCanvasAssistantTurn(turn, { steer: feedback ? null : steer })
    }
    const onAccepted = () => {
      accepted = true
      if (queued) removeQueued(queued.id)
      else if (fromDraft) { consumeSelection(skillSnapshot); files.consume(attachments) }
    }
    const onContent = (_delta: string, content: string) => {
      if (cancelled) return
      fullContent = content
      update(current => current.map(message => message.id === replyId ? { ...message, content: canvasReplySegment(content, previousContent), status: 'pending' } : message))
    }
    const onCanvasActivity = (activity: CanvasChatActivity) => {
      if (cancelled) return
      if (activity.question && activity.kind === 'question') {
        askedDirection = true
        if (feedback) activity = { ...activity, question: { ...activity.question, directionCanvasId: canvasId,
          directionNodeId: activity.question.directionNodeId || feedback.target?.id } }
      }
      if (activity.toolName === 'oxlyc_install_canvas_skill' && activity.status === 'done') window.dispatchEvent(new Event('oxlyc-canvas-skills-changed'))
      update(current => {
        const target = current.find(message => replyIds.has(message.id) && message.canvasActivity?.some(item => item.id === activity.id))?.id || replyId
        return current.map(message => message.id === target ? applyCanvasChatActivity(message, activity, { projectId, canvasId }) : message)
      })
    }
    const onStatus = (label: string) => { if (!cancelled) updateCanvasAssistantTurn(turn, { status: nativeCanvasStatusLabel(label) }) }
    const onCancelReady = (cancel: () => void) => {
      cancelProvider = cancel
      if (cancelled) cancel()
    }
    const onApproval = (event: Approval) => {
      // Compatibility for an already-connected native runtime. New host turns authorize centrally.
      const approved = !cancelled && useCanvasAssistantTurn.getState().turn === turn && getDesktopActiveProjectId() === projectId
      void event.confirm(approved).catch(error => {
        if (!approved || cancelled) return
        update(current => current.map(message => message.id === replyId ? { ...message,
          content: message.content + '\n\n执行授权未送达：' + (error instanceof Error ? error.message : String(error)) } : message))
        turn.cancel()
      })
    }
    const send = async () => {
      let assetReference = feedback?.reference || ''
      if (feedback?.target) {
        const node = feedback.target
        const { loadAssetFeedbackSource } = await import('../agent/assetFeedbackSource')
        const source = await loadAssetFeedbackSource(projectId, node).catch(() => undefined)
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
      if (!snapshot) return sendNativeCanvasMessage({ agent, projectId, canvasId, threadId, message: text, assetReference, assetFeedback: feedback?.mode, model: queued?.model ?? selectedModel,
        reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort, skillIds: selectedSkill ? [selectedSkill.id] : [],
        contextWindow: queued ? queued.contextWindow : contextWindow,
        attachments,
        selectedNodeIds,
        onContent, onCancelReady, onApproval, onCanvasActivity, onSteerReady, onAccepted,
        onStartRejected: () => {
          if (!queued && fromDraft && !cancelled && mounted.current && ownerRef.current === owner && getActiveConversationId('generation') === threadId) {
            setNativeDrafts(current => current[nativeDraftKey] ? current : { ...current, [nativeDraftKey]: text })
          }
        },
        onSkillLoaded: id => update(current => current.map(message => message.id === userId && message.nativeSkill?.id === id
          ? { ...message, nativeSkill: { ...message.nativeSkill, status: 'provided' } } : message)),
        onStatus })
      const { response } = await sendGenerationCanvasAgentMessage({ message: text, assetReference, assetFeedback: feedback?.mode, projectId, canvasId, snapshot, selectedNodes: snapshot.nodes.filter(node => snapshot.selectedNodeIds?.includes(node.id)),
        attachments,
        canvasTextApi: queued?.hermesModel || hermesOptions.choice,
        canvasSkillId: selectedSkill?.id,
        roleId: CANVAS_ASSISTANT_ID, mode: 'agent', sessionKey: assistantSessionKey({ area: 'generation', roleId: CANVAS_ASSISTANT_ID, projectId, threadId }), onContent, onCancelReady, onCanvasActivity, onStatus, onSteerReady, onAccepted,
        onToolCall: event => onApproval({ id: event.toolCallId, kind: 'canvas', description: String((event.args as Record<string, unknown> | undefined)?.description || (event.args as Record<string, unknown> | undefined)?.message || '请确认是否允许这次画布操作。'),
          confirm: async approved => { await event.confirm({ ok: approved, ...(approved ? {} : { message: '用户取消' }) }) } }),
      })
      return response
    }
    void send().then(response => {
      completionStatus = cancelled ? 'cancelled' : 'done'
      if (!cancelled && feedback?.mode === 'directions' && !askedDirection) {
        onCanvasActivity({ id: crypto.randomUUID(), toolName: 'canvas.feedback', kind: 'question', label: '选择修改方向',
          status: 'done', question: fallbackDirectionQuestion(canvasId, feedback, haveSource) })
      }
      fullContent = response.text || fullContent
      if (queued) removeQueued(queued.id)
      if (cancelled) holdQueued('当前回复已停止，点击立刻发送继续。')
      update(current => current.map(message => message.id === replyId ? { ...settleCanvasChatActivities(message, completionStatus as 'done' | 'cancelled'), content: canvasReplySegment(fullContent, previousContent) || message.content, status: completionStatus, usage: response.usage,
        ...('finishReason' in response && response.finishReason === 'length' ? { truncated: true } : {}) }
        : replyIds.has(message.id) ? settleCanvasChatActivities(message, completionStatus as 'done' | 'cancelled') : message))
    }).catch(error => {
      completionStatus = cancelled ? 'cancelled' : 'error'
      if (queued) holdQueued('发送未完成，请核对聊天记录后再决定是否重发。', queued.id)
      holdQueued(cancelled ? '当前回复已停止，点击立刻发送继续。' : '上一条回复出错，队列已暂停。')
      update(current => current.map(message => message.id === replyId ? { ...settleCanvasChatActivities(message, cancelled ? 'cancelled' : 'error'), content: cancelled ? message.content : message.content + (message.content ? '\n\n' : '') + (error instanceof Error ? error.message : String(error)), status: cancelled ? 'cancelled' : 'error' }
        : replyIds.has(message.id) ? settleCanvasChatActivities(message, cancelled ? 'cancelled' : 'error') : message))
    }).finally(() => {
      if (!queued && fromDraft && !accepted) files.release(attachments)
      finish()
    })
    return true
  }, [paused, canvasId, projectId, roleId, owner, native, agent, agentName, selectedModel, reasoningEffort, contextWindow, skillId, selection, consumeSelection, options.skills, nativeDraftKey, setDraft, queueScope, removeQueued, holdQueued, files, hermesOptions.choice])

  const sendDraft = (text: string) => {
    if (paused || files.blocked || (!text.trim() && !files.availableCount)) return
    setQueueError('')
    if (!useCanvasAssistantTurn.getState().turn && !queue.rows.length) { submit(text); return }
    try {
      const attachments = sanitizeCanvasAttachments(files.snapshot())
      const skill = options.skills.find(skill => skill.id === skillId)
      queue.enqueue(text.trim() ? text : '请查看这些附件。', { attachments,
        ...(skill ? { nativeSkill: { id: skill.id, name: skill.name } } : {}),
        ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }), selectedNodeIds: useGenerationCanvasStore.getState().selectedNodeIds })
      files.consume(attachments)
      consumeSelection(selection)
      setDraft('')
    } catch (error) { setQueueError(error instanceof Error ? error.message : String(error)) }
  }
  const answerQuestion = (messageId: string, questionId: string, optionId: string) => {
    if (paused || preview || backgroundThread) return
    const liveMessages = useGenerationCanvasStore.getState().generationAiMessages
    const index = liveMessages.findIndex(message => message.id === messageId)
    if (index < 0 || liveMessages.slice(index + 1).some(message => message.role === 'user')) return
    const question = liveMessages[index].canvasActivity?.find(activity => activity.question?.id === questionId)?.question
    const option = question?.options.find(item => item.id === optionId)
    const threadId = getActiveConversationId('generation')
    if (!question || question.answer || !option || !threadId) return
    if (question.directionCanvasId && question.directionCanvasId !== canvasId) return
    const text = `关于“${question.prompt}”：${option.value}`
    try {
      if (useCanvasAssistantTurn.getState().turn || queue.rows.length) queue.enqueue(text, { ...(native ? { model: selectedModel, reasoningEffort, contextWindow } : { hermesModel: hermesOptions.choice }), selectedNodeIds: useGenerationCanvasStore.getState().selectedNodeIds })
      else { if (!submit(text, undefined, false)) return }
      updateRoleConversationMessages('generation', roleId, threadId, current => current.map(message => message.id === messageId ? { ...message,
        canvasActivity: message.canvasActivity?.map(activity => activity.question?.id === questionId ? { ...activity, question: { ...activity.question, answer: optionId } } : activity),
      } : message), projectId)
      setQueueError('')
    } catch (error) { setQueueError(error instanceof Error ? error.message : String(error)) }
  }
  const queuedSteerError = (row: CanvasQueuedMessage) => {
    const turn = connection.turn
    const canvas = useGenerationCanvasStore.getState()
    const question = canvas.generationAiMessages.at(-1)?.canvasActivity?.filter(activity => activity.question).at(-1)?.question
    if (canvasAssetFeedback(row.text, canvas.nodes, row.selectedNodeIds ?? canvas.selectedNodeIds, canvasId, question)) return '资产提示词咨询会在本轮结束后单独处理'
    if (row.attachments?.length || row.nativeSkill) return '这条消息含附件或 Skill，等本轮结束后完整发送'
    if (!native && turn && JSON.stringify(row.hermesModel) !== JSON.stringify(turn.hermesModel)) return '这条消息的模型或档位与当前轮不同，请等本轮结束后按原配置发送'
    return native && turn && (row.model !== turn.model || row.reasoningEffort !== turn.reasoningEffort || row.contextWindow !== turn.contextWindow)
      ? '这条消息的模型或档位与当前轮不同，请等本轮结束后按原配置发送' : undefined
  }
  const sendQueued = async (id: string) => {
    if (paused || preview) return
    const { turn, steer } = useCanvasAssistantTurn.getState()
    if (turn && (!steer || turn.scope !== queue.scope)) return
    const existing = queue.rows.find(row => row.id === id)
    if (existing?.attachmentError) return
    if (turn && existing && queuedSteerError(existing)) return
    const row = queue.claim(id)
    if (!row) return
    if (!turn) {
      if (!submit(row.text, row)) queue.restore(row.id, row.state, row.error)
      return
    }
    const commit = turn.prepareFollowup(row)
    try { await steer!(row.id, row.text); commit(); queue.remove(row.id) }
    catch (error) {
      queue.hold(`补充发送未确认：${error instanceof Error ? error.message : String(error)}。请核对后再重试。`, row.id)
      queue.hold('补充发送未确认，队列已暂停。')
    }
  }
  React.useEffect(() => {
    const first = queue.rows[0]
    if (!useCanvasAssistantTurn.getState().turn && !paused && !preview && first?.state === 'queued' && !queue.rows.some(row => row.state === 'sending')) {
      const row = queue.claim(first.id)
      if (row && !submit(row.text, row)) queue.restore(row.id, row.state, row.error)
    }
  })

  React.useEffect(() => {
    const handle = (event: Event) => { const request = (event as CustomEvent<FixationPlanningRequest>).detail; if (request) submit(buildFixationPlanningMessage(request.storyText), undefined, false) }
    window.addEventListener(FIXATION_PLANNING_EVENT, handle)
    return () => window.removeEventListener(FIXATION_PLANNING_EVENT, handle)
  }, [submit])

  if (collapsed) return <aside className="generation-canvas-v2-assistant" data-collapsed="true">
    <WorkbenchButton className="generation-canvas-v2-assistant__launcher" onClick={() => setCollapsed(false)}><OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" /></WorkbenchButton>
  </aside>

  return <aside className="generation-canvas-v2-assistant canvas-assistant" data-collapsed="false" data-has-draft={!!draft.trim()} aria-label={native ? '本机智能体画布助手' : 'Hermes 画布助手'}>
    <CanvasAssistantHeader busy={busy || options.importing || !!options.deleting} mode={preferences.mode} agent={agent} onModeChange={mode => updatePreferences({ mode })}
      connectionSettings={native ? <CanvasConnectionSettings agent={agent} name={agentName} status={nativeStatus} loading={options.loading} refreshing={options.refreshing} checkingClients={clientSetup.checking}
        onRefresh={() => { void clientSetup.refresh(); if (!busy) void options.refresh() }} /> : undefined}
      onAgentChange={agent => updatePreferences({ mode: 'native', agent })}
      onNewConversation={() => { selectSkill(''); startNewConversation('generation') }} onCollapse={() => setCollapsed(true)} onPreviewHistory={setPreview} />
    {preview ? <div className="canvas-assistant__archive-note">以前的聊天保留原样，仅供查看。<button type="button" onClick={() => setPreview(null)}>返回画布助手</button></div> : null}
    <div className="canvas-assistant__body">
    <div className="canvas-assistant__conversation">
    <div className="canvas-assistant__messages" ref={scrollRef}>
      {!preview && projectId ? <CanvasAssistantProductionStatus projectId={projectId} /> : null}
      {!visibleMessages.length ? <div className="canvas-assistant__empty"><OxlycAILabel markSize={28} wordSize={19} suffix="AI" suffixVariant="dot" /><h3>{native ? `和本机 ${agentName} 一起工作` : '一起整理这张画布'}</h3>
        <p>{native ? '选择模型和 Skill，直接对话、处理文字或操作当前画布。' : '创建节点、修改文字、连接素材，或调整分组和排版。'}</p>
        <div className="canvas-assistant__suggestions">{(native ? ['帮我整理画布里的文字', '检查画布中的节点，提出修改建议'] : ['把选中的节点横向排齐', '帮我检查画布里的节点和连线']).map(text => <button type="button" key={text} onClick={() => { setDraft(text); composerRef.current?.querySelector('textarea')?.focus() }}>{text}</button>)}</div></div> : null}
      {visibleMessages.map((message, index) => message.role === 'user' ? <div key={message.id} className="canvas-assistant__user-turn">
        <UserMessageBubble content={message.content} attachments={message.attachments} />
        {message.nativeSkill ? <div className="canvas-assistant__message-skill" title={message.nativeSkill.status === 'provided' ? 'Skill规则已提供给本条请求' : '本条消息附加的 Skill'}>
          本条 Skill · {message.nativeSkill.name}{message.nativeSkill.status === 'provided' ? ' · 已提供' : ''}</div> : null}
      </div> : <CanvasAssistantMessage key={message.id} message={message} projectId={projectId} canvasId={canvasId} pendingLabel={busy ? native ? nativeStatus : runtimeStatus || undefined : undefined}
        onQuestionReply={!preview && !paused && !backgroundThread && !visibleMessages.slice(index + 1).some(item => item.role === 'user') ? (questionId, optionId) => answerQuestion(message.id, questionId, optionId) : undefined}
        onQuestionFreeText={!preview && !paused && !backgroundThread ? () => composerRef.current?.querySelector('textarea')?.focus() : undefined} />)}
    </div>
    <TextSelectionCopyMenu key={skillScopeKey + ':' + (preview?.id || '')} containerRef={scrollRef} />
    {showScrollToBottom ? <button type="button" className="canvas-assistant__latest" onClick={scrollToBottom} aria-label="回到最新消息">↓ 最新消息</button> : null}
    </div>
    <div className="canvas-assistant__writing-pane">
    {!preview ? <CanvasAssistantQueue key={queue.scope} rows={queue.rows} busy={!!connection.turn} canSteer={canSteer} paused={paused} steerError={queuedSteerError}
      onSend={id => { void sendQueued(id) }} onDelete={queue.remove} onEditStart={queue.startEdit}
      onEdit={queue.edit} onEditCancel={queue.cancelEdit} /> : null}
    {background && !preview ? <div role="status" className="canvas-assistant__archive-note">{runningScene ? `场次 ${runningScene}` : '原会话'} 的助手正在处理，新消息将排队。</div> : null}
    {queueError ? <p className="canvas-assistant__native-error" role="alert">{queueError}</p> : null}
    {!preview ? <CanvasAssistantComposer formRef={composerRef} draft={draft} busy={busy} paused={paused} inputDisabled={inputDisabled} onDraftChange={setDraft} onSubmit={() => sendDraft(draft)}
      attachmentInput={files} attachmentScope={roleReady ? { projectId, canvasId } : undefined}
      placeholder={native ? `和 ${agentName} 对话，或让它处理当前画布…` : undefined}
      hint="任务默认授权执行 · 消耗额度时会提示"
      onStop={() => { queue.hold('当前回复已停止，点击立刻发送继续。'); if (connection.turn?.scope === queue.scope) connection.turn.cancel() }}
      controls={native ? <NativeCanvasControls key={agent}
        setupActions={<CanvasClientSetupActions key={agent} client={agent} setup={clientSetup} onRefresh={() => { if (!busy) void options.refresh() }}
          installed={options.runtime?.installed} signedIn={options.runtime?.loggedIn} />} models={options.runtime?.models || []} model={selectedModel} skills={options.skills} skillId={skillId}
        contextWindow={contextWindow} onContextWindowChange={value => {
          const contexts = { ...preferences.contextsByAgent[agent] }
          if (value === undefined) delete contexts[selectedModel]; else contexts[selectedModel] = value
          updatePreferences({ contextsByAgent: { ...preferences.contextsByAgent, [agent]: contexts } })
        }}
        reasoningEffort={reasoningEffort} onReasoningEffortChange={value => updatePreferences({ effortsByAgent: {
          ...preferences.effortsByAgent, [agent]: { ...preferences.effortsByAgent[agent], [selectedModel]: value },
        } })} onFocusInput={() => composerRef.current?.querySelector('textarea')?.focus()}
        busy={busy} loading={options.loading} importing={options.importing}
        onRetryModels={options.modelReadFailed ? () => void options.refresh() : undefined}
        error={nativeError || (!options.loading && options.runtime && (!options.runtime.installed || !options.runtime.loggedIn || !modelAvailable) ? nativeStatus : '')}
        deleting={options.deleting} onAddFiles={files.openFilePicker}
        onDeleteSkill={id => { const snapshot = selection; void options.deleteSkill(id).then(deleted => { if (deleted && snapshot.skillId === id) consumeSelection(snapshot) }) }}
        skillNotice={skillNotice.scopeKey === skillScopeKey && skillId ? skillNotice.text : ''}
        onModelChange={model => updatePreferences({ modelsByAgent: { ...preferences.modelsByAgent, [agent]: model } })}
        onSkillChange={id => { setSkillNotice({ scopeKey: skillScopeKey, text: '' }); selectSkill(id) }} />
        : <HermesCanvasControls options={hermesOptions} preferred={preferences.hermesModel} onChange={hermesModel => updatePreferences({ hermesModel })}
          skills={options.skills} skillId={skillId} skillError={options.error} importing={options.importing}
          deleting={options.deleting} onDeleteSkill={id => { const snapshot = selection; void options.deleteSkill(id).then(deleted => { if (deleted && snapshot.skillId === id) consumeSelection(snapshot) }) }}
          onSkillChange={selectSkill}
          onFocusInput={() => composerRef.current?.querySelector('textarea')?.focus()}
          onAddFiles={files.openFilePicker} disabled={inputDisabled} />} /> : null}
    </div>
    </div>
  </aside>
}
