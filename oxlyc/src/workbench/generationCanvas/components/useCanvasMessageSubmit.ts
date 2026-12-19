import React from 'react'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { sendGenerationCanvasAgentMessage } from '../agent/generationCanvasAgentClient'
import { createCanvasReplyPublisher } from '../agent/canvasReplyPublisher'
import { sendNativeCanvasMessage, type NativeCanvasAgent, type NativeCanvasSkill } from '../agent/nativeCanvasClient'
import { nativeCanvasStatusLabel } from '../agent/nativeCanvasStatus'
import { nativeCanvasAgentNames } from '../agent/nativeCanvasAgents'
import type { useNextMessageSkill } from '../agent/canvasAssistantPreferences'
import { getCanvasAssistantConnection, startCanvasAssistantTurn, updateCanvasAssistantTurn, type CanvasAssistantTurn } from '../agent/canvasAssistantTurn'
import { codexTurnSelection } from '../agent/canvasSteerSelection'
import { assistantSessionKey } from '../../ai/assistantRoles'
import { bindDoubaoCanvasThread, getActiveConversationId, getCanvasAssistantRole, updateRoleConversationMessages, isProjectConversationReady, flushPendingConversationWrite } from '../../ai/conversationPersistence'
import { listThreads } from '../../ai/conversationThreads'
import { canvasReplySegment } from '../agent/canvasReplySegment'
import { latestCanvasWriterFailure } from '../agent/canvasWriterRetry'
import { canvasWriterConflictMessage } from '../agent/canvasWriterConflictMessage'
import { canvasToolReply, incompleteCanvasReply } from '../agent/canvasToolReply'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { CanvasChatActivity, CanvasChoiceReply } from '../../../../electron/shared/canvasChat'
import { wardrobeEditPrompt } from '../../../../electron/shared/drama/wardrobeEdit'
import { canvasAssetFeedback, fallbackDirectionQuestion } from '../agent/assetFeedback'
import { resolveFeedbackCards } from '../agent/assetFeedbackCards'
import { applyCanvasChatActivity, canvasClarificationHistory, settleCanvasChatActivities } from '../agent/canvasChatMessages'
import { formatCanvasClarification } from '../../../../electron/shared/canvasChat'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import type { AttachmentRequest } from './CanvasAttachmentActions'
import { expandAttachmentAction, scriptNodeAttachment } from '../agent/attachmentActions'
import { isScriptDocumentNode } from '../model/scriptDocument'
import { canvasReplyChoices } from '../agent/canvasReplyChoices'
import { canvasSkillName, messageWritingSkill } from '../agent/messageWritingSkill'
import type { useDoubaoCanvasAccountSwitch } from './useDoubaoCanvasAccountSwitch'
import type { useNativeCanvasAttachments } from './useNativeCanvasAttachments'
import { sanitizeCanvasAttachments } from '../../../../electron/shared/canvasAttachments'
import { canvasDocumentContext } from '../agent/canvasDocumentContext'
import { createCanvasQueueActions, lastQuestionTime, pauseChatQueue } from './useCanvasAssistantQueue'
import { drainNextCanvasMessage } from '../agent/drainNextCanvasMessage'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { LEGACY_NATIVE_CANVAS_SKILL_IDS, type NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import { canRequestShot, type BlockingAssistantTask } from '../../dramaAssets/blockingAssistantTask'
import { dramaContinuationContext } from '../agent/dramaContinuationContext'

type Approval = { id: string; kind: 'command' | 'file' | 'canvas'; description: string; confirm: (approved: boolean) => Promise<void> }

type SubmitOptions = {
  projectId: string; canvasId: string; roleId: string; activeThreadId: string
  paused: boolean; native: boolean; agent: NativeCanvasAgent
  selectedModel: string; reasoningEffort?: string; contextWindow?: number
  hermesModel: CanvasQueuedMessage['hermesModel']
  availableSkills: NativeCanvasSkill[]
  nextSkill: ReturnType<typeof useNextMessageSkill>
  files: ReturnType<typeof useNativeCanvasAttachments>
  currentAccount: ReturnType<typeof useDoubaoCanvasAccountSwitch>['currentAccount']
  readConnection: () => ReturnType<typeof getCanvasAssistantConnection>
  getDraft: () => string; setDraft: (value: string) => void
  onDirectSubmit: () => void; setQueueError: (value: string) => void
  trackPetTurn: (scope: string, messageId: string) => void
}

/** One send path for both assistant surfaces, including queued, shortcut and retried messages. */
export function useCanvasMessageSubmit({
  projectId, canvasId: panelCanvasId, roleId, activeThreadId, paused, native, agent, selectedModel,
  reasoningEffort, contextWindow, hermesModel, availableSkills, nextSkill, files, currentAccount,
  readConnection, getDraft, setDraft, onDirectSubmit, setQueueError, trackPetTurn,
}: SubmitOptions) {
  const { selection, consumeSelection, skillId } = nextSkill
  const doubao = native && agent === 'doubao'
  const agentName = nativeCanvasAgentNames[agent]
  const mounted = React.useRef(true)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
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
    draftTarget?: Pick<CanvasQueuedMessage, 'pinnedNodeId' | 'pinnedWireSide' | 'selectedNodeIds'> & Partial<AttachmentRequest>): boolean {
    const pinnedNodeId = queued?.pinnedNodeId ?? draftTarget?.pinnedNodeId
    const wireSide = queued?.pinnedWireSide ?? draftTarget?.pinnedWireSide
    const action = queued?.attachmentAction ?? retry?.attachmentAction ?? draftTarget?.attachmentAction
    const direct = !!draftTarget?.attachmentAction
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
    const canvas = useGenerationCanvasStore.getState()
    const visibleCanvas = origin.activeCanvasId === canvasId
    const stored = visibleCanvas ? undefined : origin.canvases.find(c => c.id === canvasId)?.snapshot
    if (!visibleCanvas && !stored) return false
    const nodes = (stored ?? canvas).nodes
    const pin = pinnedNodeId ? nodes.find(node => node.id === pinnedNodeId) : undefined
    let attachments: ReturnType<typeof sanitizeCanvasAttachments> = []
    try {
      if (retry?.nativeSkill && !availableSkills.some(skill => skill.id === retry.nativeSkill!.id)) throw new Error('原消息使用的 Skill 当前不可用，请重新选择后发送。')
      attachments = sanitizeCanvasAttachments(queued ? queued.attachments : retry ? retry.attachments : direct ? draftTarget?.attachments : fromDraft ? files.snapshot() : [])
      if (pin && isScriptDocumentNode(pin) && !attachments.some(file => file.source?.nodeId === pin.id))
        attachments = sanitizeCanvasAttachments([...attachments, scriptNodeAttachment(pin, projectId, canvasId)])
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
    if (shot && !canRequestShot(shot, canvasId, canvas.nodes)) {
      setQueueError('请回到原画布，确认目标视频节点已解锁并保留镜头内容。')
      return false
    }
    const history = queued ? thread.messages : canvas.generationAiMessages
    const userMessageIndex = retry ? history.findIndex(message => message.id === retry.id) : history.length
    if (userMessageIndex < 0) return false
    const failedReply = native && agent === 'codex' && retry ? latestCanvasWriterFailure(history, retry.id) : undefined
    const attachedNodes = new Set(attachments.flatMap(item => item.source ? [item.source.nodeId] : []))
    if (pinnedNodeId && !pin) {
      const reason = '引用的节点已经移除，请重新选择。'
      if (queued) holdQueued(reason, queued.id)
      else setQueueError(reason)
      return !!queued
    }
    const selectionIds = shot ? [shot.nodeId] : pinnedNodeId ? [pinnedNodeId] : queued ? queued.selectedNodeIds ?? []
      : retry ? failedReply?.retrySelectedNodeIds ?? [] : draftTarget?.selectedNodeIds ?? canvas.selectedNodeIds
    // File icons carry an original attachment. Selecting their empty text shell
    // as another input can send the agent down the text-node reading path.
    const selectedNodeIds = [...new Set([...selectionIds, ...attachedNodes])]
      .filter(id => !attachedNodes.has(id) || !isScriptDocumentNode(nodes.find(node => node.id === id)))
    const priorHistory = history.slice(0, userMessageIndex)
    const documentContext = action || shot || doubao && !thread.doubaoAccountKey ? undefined
      : canvasDocumentContext(priorHistory, text, attachments, projectId, canvasId, canvasChoice)
    const priorDocuments = documentContext?.documents ?? []
    const lastReply = history[userMessageIndex - 1]
    const lastQuestion = lastReply?.role === 'assistant' ? lastReply.canvasActivity?.filter(activity => activity.question).at(-1)?.question : undefined
    const selectedSkill = queued ? queued.nativeSkill : retry ? retry.nativeSkill : direct ? draftTarget?.nativeSkill : fromDraft ? messageWritingSkill(text, availableSkills, skillId, history) : undefined
    let instruction = text
    if (action) {
      try {
        if (action === 'reverse' && native && (agent === 'doubao' || agent === 'doubaocli'))
          throw new Error('当前豆包画布连接无法读取图片，请切换到支持识图的助手后再反推。')
        instruction = expandAttachmentAction(action, attachments, stored?.nodes ?? canvas.nodes, selectedSkill && canvasSkillName(selectedSkill))
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        if (queued) holdQueued(reason, queued.id)
        else setQueueError(reason)
        return !!queued
      }
    }
    const feedback = action || shot ? undefined : canvasAssetFeedback(text, stored?.nodes ?? canvas.nodes, selectedNodeIds, canvasId, pinnedNodeId ? undefined : lastQuestion,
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
      hermesModel: queued?.hermesModel || hermesModel,
      flushReply: publisher.flush,
      petWire: pinnedNodeId && wireSide ? { nodeId: pinnedNodeId, wireSide } : undefined,
      codexSelection: undefined as CanvasAssistantTurn['codexSelection'],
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
    if (direct) files.reserve(attachments)
    if (!queued) onDirectSubmit()
    const pendingReply: WorkbenchAiMessage = { id: replyId, role: 'assistant', content: '', status: 'pending', createdAt: failedReply?.createdAt ?? Date.now() }
    update(current => failedReply ? current.map(message => message.id === replyId ? pendingReply : message) : [...current, { id: userId, role: 'user', content: text, createdAt: Date.now(),
      ...(canvasChoice && { canvasChoice }), ...(shot && { blockingShotTarget: shot }),
      ...(action && { attachmentAction: action }),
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
      else if (direct) files.consume(attachments)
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
    const restoreUnsentDraft = () => {
      if (queued || !fromDraft || cancelled || !mounted.current || getDraft()) return
      const current = useProjectCanvasStore.getState()
      if (getDesktopActiveProjectId() === projectId && current.projectId === projectId && current.activeCanvasId === canvasId &&
          getCanvasAssistantRole() === roleId && getActiveConversationId('generation') === threadId) setDraft(body)
    }
    const send = async () => {
      const bridge = getDesktopBridge()?.nativeCanvas
      if (queued?.nativeSkill && !LEGACY_NATIVE_CANVAS_SKILL_IDS.some(id => id === queued.nativeSkill!.id)) {
        const skills = await bridge?.skills?.() ?? availableSkills
        if (!skills.some(skill => skill.id === queued.nativeSkill!.id))
          throw new Error('这条排队消息的 Skill 已删除或不可用。请重新选择 Skill 后再发送。')
      }
      if (cancelled) return { text: '' }
      let feedbackMode = feedback?.mode
      let assetFeedbackCardId: string | undefined
      let sourceAssetId: string | undefined
      let assetReference = feedback?.reference || (!shot && !attachments.length && !selectedSkill
        ? dramaContinuationContext(text, priorHistory) : '')
      const clarification = !action && !shot && !feedback && !documentContext?.fresh && lastQuestion ? canvasClarificationHistory(priorHistory, canvasId, canvasChoice) : []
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
      let canvasTurnToken: string | undefined
      try {
        canvasTurnToken = await bridge?.reserveTurn?.({ projectId, canvasId, threadId, roleId })
      } catch (error) {
        restoreUnsentDraft()
        const reason = (error instanceof Error ? error.message : String(error))
          .replace(/^Error invoking remote method 'oxlyc:native-canvas:reserve-turn':\s*(?:Error:\s*)?/, '')
        throw new Error(reason || '画布助手未能启动，请重新打开原项目后重发。', { cause: error })
      }
      if (cancelled) return { text: '' }
      const currentProject = useProjectCanvasStore.getState()
      if (!canvasTurnToken && (getDesktopActiveProjectId() !== projectId || currentProject.projectId !== projectId || currentProject.activeCanvasId !== canvasId))
        throw new Error('原画布已切换，当前桌面版本无法在后台发送。')
      const sourceSelection = pinnedNodeId ? selectedNodeIds : assetFeedbackCardId || feedback?.source === 'chat' ? []
        : feedback?.source === 'canvas' ? (feedback.target ? [feedback.target.id] : []) : selectedNodeIds
      if (native && agent === 'codex') turn.codexSelection = codexTurnSelection(nodes, sourceSelection, pin, attachments)
      if (!snapshot) return sendNativeCanvasMessage({ agent, projectId, canvasId, threadId, canvasTurnToken, expectedDoubaoAccount, message: instruction, clarification, assetReference, assetFeedback: feedbackMode, assetFeedbackCardId, model: queued?.model ?? selectedModel,
        reasoningEffort: queued ? queued.reasoningEffort : reasoningEffort, skillIds: selectedSkill ? [selectedSkill.id] : [],
        contextWindow: queued ? queued.contextWindow : contextWindow,
        attachments, priorDocuments,
        selectedNodeIds: sourceSelection,
        onContent, onCancelReady, onApproval, onCanvasActivity, onSteerReady, onAccepted,
        onStartRejected: restoreUnsentDraft,
        onSkillLoaded: id => update(current => current.map(message => message.id === userId && message.nativeSkill?.id === id
          ? { ...message, nativeSkill: { ...message.nativeSkill, status: 'provided' } } : message)),
        onStatus })
      const { response } = await sendGenerationCanvasAgentMessage({ message: instruction, assetReference: [assetReference, formatCanvasClarification(clarification)].filter(Boolean).join('\n\n'), assetFeedback: feedbackMode, assetFeedbackCardId, projectId, canvasId, canvasTurnToken,
        snapshot: { ...snapshot, selectedNodeIds: sourceSelection }, selectedNodes: snapshot.nodes.filter(node => sourceSelection.includes(node.id)),
        attachments, priorDocuments,
        canvasTextApi: queued?.hermesModel || hermesModel,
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
  }, [paused, panelCanvasId, projectId, roleId, activeThreadId, canSendQueued, readConnection, currentAccount, native, agent, agentName, doubao, selectedModel, reasoningEffort, contextWindow, skillId, selection, consumeSelection, availableSkills, getDraft, setDraft, files, hermesModel, trackPetTurn, onDirectSubmit, setQueueError])
  return { submit, canSendQueued }
}
