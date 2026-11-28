import { useEffect, useRef } from 'react'
import { readBotClipboardImage, pickBotFolders } from './parent-bridge'
import { formatRefValue } from '@/components/assistant-ui/directive-text'
import { atom, computed } from 'nanostores'
import { useStore } from '@nanostores/react'
import { ChatView } from '@/app/chat'
import { BotModelControls, botModelRequest } from './bot-model-controls'
import { createBotProjectGateway } from './bot-capability-gateway'
import { SessionViewProvider, type SessionView } from '@/app/chat/session-view'
import { ComposerScopeProvider, ComposerSurfaceProvider } from '@/app/chat/composer/scope'
import { requestComposerInsert } from '@/app/chat/composer/focus'
import { handleServerRequest } from '@/app/session/hooks/use-message-stream/gateway-event/server-requests'
import { handleInputRequestEvent } from '@/app/session/hooks/use-message-stream/gateway-event/input-requests'
import { sessionInfoStatePatch } from '@/app/session/hooks/use-message-stream/utils'
import { createClientSessionState, markReasoningEffortPending } from '@/lib/chat-runtime'
import { appendMidTurnUserMessage, finalizeStoppedMessages } from '@/app/session/hooks/use-prompt-actions/rewind'
import { markSessionRecentlyInterrupted, withSessionNotFoundResume, type SubmitTextOptions } from '@/app/session/hooks/use-prompt-actions/utils'
import type { ClientSessionState } from '@/app/types'
import { HermesGateway, setApiRequestProfile } from '@/hermes'
import { toChatMessages, textPart, appendAssistantTextPart, appendReasoningPart, mergeFinalAssistantText, upsertToolPart, type ChatMessage, type GatewayEventPayload } from '@/lib/chat-messages'
import { createComposerAttachmentScope } from '@/store/composer'
import { $gateway, setPrimaryGateway, setPrimaryGatewayConnectionId, reportPrimaryGatewayState } from '@/store/gateway'
import { $activeGatewayProfile } from '@/store/profile'
import { $activeSessionId, $selectedStoredSessionId, $gatewayState, $busy, $awaitingResponse, $sessions, $sessionsLoading } from '@/store/session'
import { $sessionStates } from '@/store/session-states'
import { notifyError } from '@/store/notifications'
import { clearAllPrompts, setApprovalRequest } from '@/store/prompts'
import { clearClarifyRequest } from '@/store/clarify'
import { setSessionCompacting } from '@/store/compaction'
import { resetSessionBackground } from '@/store/composer-status'
import { clearSessionSubagents } from '@/store/subagents'
import { clearSessionTodos } from '@/store/todos'
import { setSessionDraftingTool } from '@/store/tool-drafting'
import { localizeTurnFailureNotice } from './turn-failure-notice'
import { reconcileChatSnapshot } from './chat-snapshot'
import { AgentReplyContext, type AgentReplyDisplay } from './agent-reply-context'
import { queryClient } from '@/lib/query-client'
import { ROSTER_KEY, useRoster } from '@/plugins/hermes-bots/data'
import { displayName } from '@/plugins/hermes-bots/labels'
import type { ProviderActivitySnapshot } from './provider-activity-types'
import { ProviderActivityBar } from './provider-activity'

type BotModelTarget = { model: string; provider: string; reasoningEffort?: string }
export type BotModelSyncStatus = { actual: BotModelTarget; pending?: BotModelTarget; error?: string; selectionId: string }
export type ChatSnapshot = { session_id: string; stored_session_id?: string; messages?: any[]; running?: boolean; inflight?: boolean | { status?: string; error?: string } | null; cwd?: string; model?: string; provider?: string; modelSync?: BotModelSyncStatus; reasoning_effort?: string; reasoning_effort_wire?: string; lazy?: boolean; desktop_protocol?: string; info?: { cwd?: string; model?: string; provider?: string; modelSync?: BotModelSyncStatus; reasoning_effort?: string; reasoning_effort_wire?: string; lazy?: boolean; desktop_protocol?: string }; open_requests?: { id: string; method: string; params: Record<string, unknown> }[]; pending_approval?: any }
type Rpc = <T>(profile: string, method: string, params?: Record<string, unknown>, timeoutMs?: number, tracksOpening?: boolean) => Promise<T>
const chats = new Map<string, NativeChatSession>()
let activeChat: NativeChatSession | null = null
const activeRuntimeRef = { current: null as string | null }
const refreshBotRoster = () => { void queryClient.invalidateQueries({ queryKey: ROSTER_KEY }) }

/** UI, transcript conversion and blocking-input cards are upstream Hermes; this is the transport adapter. */
export class NativeChatSession {
  readonly $title = atom('')
  readonly $providerActivity = atom<ProviderActivitySnapshot | null>(null)
  readonly $execution = atom<{ phase: 'waiting' | 'reasoning' | 'responding' | 'tool'; updatedAt: number; tool?: string }>({ phase: 'waiting', updatedAt: Date.now() })
  readonly $agentReplies = atom<Record<string, AgentReplyDisplay>>({})
  readonly $state = atom<ClientSessionState>(createClientSessionState())
  readonly $runtime = atom<string | null>(null)
  readonly $error = atom('')
  readonly $modelSync = atom<BotModelSyncStatus | null>(null)
  private readonly modelReady = atom(true)
  readonly attachments = createComposerAttachmentScope()
  readonly $awaitingInput = computed(this.$state, state => state.needsInput)
  readonly view: SessionView
  readonly gateway: HermesGateway
  private version = 0
  private refreshWork: Promise<void> | null = null
  private cancelWork: Promise<void> | null = null
  private historySignature = ''
  private disposed = false
  constructor(readonly profile: string, readonly stored: string, private rpc: Rpc) {
    const field = <T,>(select: (state: ClientSessionState) => T) => computed(this.$state, select)
    const $messages = field(state => state.messages)
    this.view = { kind: 'tile', $runtimeId: this.$runtime, $storedId: field(state => state.storedSessionId),
      $messages, $messagesEmpty: computed($messages, messages => messages.length === 0),
      $lastVisibleIsUser: computed($messages, messages => messages.at(-1)?.role === 'user'),
      $busy: field(state => state.busy), $awaitingResponse: field(state => state.awaitingResponse),
      $cwd: field(state => state.cwd), $model: field(state => state.model), $provider: field(state => state.provider),
      $fast: field(state => state.fast), $serviceTier: field(state => state.serviceTier),
      $reasoningEffort: field(state => state.reasoningEffort),
      $reasoningEffortWire: field(state => state.reasoningEffortWire ?? ''),
      $reasoningEffortPending: field(state => Boolean(state.reasoningEffortPending)),
      $turnStartedAt: field(state => state.turnStartedAt) }
    this.gateway = createBotProjectGateway(profile, rpc)
  }
  activate(snapshot?: ChatSnapshot) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- The transport tracks the active session instance.
    activeChat = this
    if (snapshot) this.applySnapshot(snapshot)
    $activeGatewayProfile.set(this.profile)
    setApiRequestProfile(this.profile)
    setPrimaryGateway(this.gateway, this.profile)
    setPrimaryGatewayConnectionId('local', 'local')
    $gateway.set(this.gateway)
    reportPrimaryGatewayState('open')
    $gatewayState.set('open')
    this.publish(this.$state.get())
    // BOT resolves its own canonical session before activating this view. The
    // upstream default stays true without its full workspace session loader,
    // which would indefinitely block the official composer's automatic queue.
    $sessionsLoading.set(false)
  }
  private publish(state: ClientSessionState) {
    this.$state.set(state)
    const runtime = this.$runtime.get()
    if (runtime) $sessionStates.set({ ...$sessionStates.get(), [runtime]: state })
    if (activeChat === this) {
      activeRuntimeRef.current = runtime
      $activeSessionId.set(runtime); $selectedStoredSessionId.set(state.storedSessionId)
      $busy.set(state.busy); $awaitingResponse.set(state.awaitingResponse)
    }
  }
  update = (updater: (state: ClientSessionState) => ClientSessionState) => {
    ++this.version
    const next = updater(this.$state.get())
    this.publish(next)
    return next
  }
  acceptModelSync(status: BotModelSyncStatus) {
    this.$modelSync.set(status)
    this.update(state => ({ ...state, model: status.actual.model || state.model, provider: status.actual.provider || state.provider,
      ...(status.actual.reasoningEffort !== undefined ? { reasoningEffort: status.actual.reasoningEffort === 'default' ? '' : status.actual.reasoningEffort } : {}) }))
    void queryClient.invalidateQueries({ queryKey: ['model-options'] })
  }
  private applySnapshot(snapshot: ChatSnapshot) {
    const sameRuntime = this.$runtime.get() === snapshot.session_id
    this.$runtime.set(snapshot.session_id)
    const current = this.$state.get()
    const info = snapshot.info || snapshot
    const title = (info as { title?: string }).title ?? (snapshot as { title?: string }).title
    if (typeof title === 'string') this.$title.set(title)
    if (info.modelSync) this.$modelSync.set(info.modelSync)
    const ready = info.desktop_protocol === 'hermes-gateway-v1' || info.lazy !== true
    if (!sameRuntime || ready) this.modelReady.set(ready)
    const messages = reconcileChatSnapshot(snapshot.messages || [])
    const replies = (snapshot as ChatSnapshot & { oxlyc_agent_replies?: Record<string, AgentReplyDisplay> }).oxlyc_agent_replies || {}
    const signature = JSON.stringify([messages, replies])
    const converted = signature === this.historySignature ? current.messages : toChatMessages(messages).map(message => message.role === 'assistant'
      ? { ...message, parts: message.parts.map(part => part.type === 'text' ? { ...part, text: localizeTurnFailureNotice(part.text) } : part) } : message)
    this.$agentReplies.set(Object.fromEntries(converted.flatMap(message => message.rowId && replies[String(message.rowId)]
      ? [[message.id, replies[String(message.rowId)]]] : [])))
    const inflight = snapshot.inflight
    const busy = !current.interrupted && Boolean(snapshot.running || (inflight && (typeof inflight !== 'object' || inflight.status !== 'error')))
    this.$providerActivity.set(busy ? (snapshot as ChatSnapshot & { oxlyc_provider_activity?: ProviderActivitySnapshot }).oxlyc_provider_activity || null : null)
    this.publish({ ...(sameRuntime ? current : markReasoningEffortPending({ ...current, reasoningEffortPending: undefined })),
      ...sessionInfoStatePatch(info), storedSessionId: snapshot.stored_session_id || this.stored,
      messages: converted,
      busy, awaitingResponse: busy && !messages.length, turnLive: busy,
      streamId: busy ? current.streamId : null, turnStartedAt: busy ? current.turnStartedAt || Date.now() : null })
    this.historySignature = signature
    $sessions.set([...$sessions.get().filter(row => row.id !== this.stored), { id: this.stored, title: this.$title.get(), profile: this.profile, message_count: messages.length } as any])
    this.$error.set(typeof inflight === 'object' && inflight?.error ? localizeTurnFailureNotice(inflight.error)
      : (snapshot as ChatSnapshot & { oxlyc_agent_reply_error?: string }).oxlyc_agent_reply_error || '')
    for (const request of snapshot.open_requests || []) this.inputRequest(request, true)
    if (snapshot.pending_approval) {
      const approval = snapshot.pending_approval
      setApprovalRequest({ sessionId: snapshot.session_id, requestId: approval.request_id || approval.id,
        command: String(approval.command || ''), description: String(approval.description || ''), choices: approval.choices,
        allowPermanent: approval.allow_permanent })
    }
  }
  refresh(throwOnError = false): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (!this.refreshWork) {
      const work = this.readSnapshot()
      this.refreshWork = work
      void work.finally(() => { if (this.refreshWork === work) this.refreshWork = null }).catch(() => undefined)
    }
    return throwOnError ? this.refreshWork : this.refreshWork.catch(() => undefined)
  }
  /** Only legacy sidecars require their initial build before a model pick.
   * Canonical owners remain lazy until a prompt and accept policy mutations now. */
  async waitForModelReady() {
    if (this.modelReady.get()) return
    const runtime = this.$runtime.get()
    await new Promise<void>((resolve, reject) => {
      let unsubscribe = () => {}
      const timer = window.setTimeout(() => finish(new Error('机器人仍在初始化，请稍后重试切换模型')), 30_000)
      const finish = (error?: unknown) => {
        window.clearTimeout(timer)
        unsubscribe()
        if (error) reject(error)
        else resolve()
      }
      unsubscribe = this.modelReady.listen(ready => { if (ready) finish() })
      if (this.modelReady.get()) { finish(); return }
      void this.rpc(this.profile, 'process.list', { session_id: runtime }).catch(finish)
    })
    if (this.disposed || runtime !== this.$runtime.get()) throw new Error('对话已变化，请重新选择模型')
  }
  private async readSnapshot() {
    const version = this.version
    try {
      // Snapshot refreshes belong to this cached chat. A background failure
      // must not mark a concurrent foreground navigation as failed.
      const snapshot = await this.rpc<ChatSnapshot>(this.profile, 'session.resume', { session_id: this.stored, profile: this.profile }, undefined, false)
      // A resume snapshot cannot overwrite deltas or an optimistic submit that arrived after the read began.
      if (version === this.version && !this.disposed) this.applySnapshot(snapshot)
    } catch (error) { this.$error.set(error instanceof Error ? error.message : String(error)); throw error }
  }
  private assistant(parts: (parts: ChatMessage['parts']) => ChatMessage['parts'], complete = false) {
    this.update(state => {
      const existing = state.streamId ? state.messages.findIndex(message => message.id === state.streamId) : -1
      const id = existing >= 0 ? state.messages[existing].id : crypto.randomUUID()
      const message: ChatMessage = { ...(existing >= 0 ? state.messages[existing] : { id, role: 'assistant', parts: [] }),
        parts: parts(existing >= 0 ? state.messages[existing].parts : []), pending: !complete && !state.interrupted }
      const messages = existing >= 0 ? state.messages.map((item, index) => index === existing ? message : item) : [...state.messages, message]
      return { ...state, messages, streamId: complete ? null : id, sawAssistantPayload: true, awaitingResponse: false,
        busy: !complete && !state.interrupted, turnLive: !complete && !state.interrupted, turnStartedAt: complete || state.interrupted ? null : state.turnStartedAt || Date.now() }
    })
  }
  private upsertTool = (_sid: string, payload: GatewayEventPayload | undefined, phase: 'running' | 'complete') => this.assistant(parts => upsertToolPart(parts, payload, phase))
  private inputRequest(request: { id: string; method: string; params: Record<string, unknown> }, replayed = false) {
    const runtime = this.$runtime.get()
    const respond = (result: Record<string, unknown>) => {
      void this.rpc(this.profile, 'request.answer', { id: request.id, result }).then(() => {
        this.update(state => ({ ...state, needsInput: false })); void this.refresh()
      }).catch(error => this.$error.set(String(error.message || error)))
    }
    handleServerRequest({ ...request, profile: this.profile, replayed, params: { ...request.params, session_id: request.params.session_id || runtime }, respond } as any,
      { activeSessionIdRef: activeRuntimeRef, sessionInterrupted: () => this.$state.get().interrupted,
        sessionStateByRuntimeIdRef: { current: new Map(Object.entries($sessionStates.get())) },
        updateSessionState: (_id, updater) => this.update(updater), upsertToolCall: this.upsertTool }, activeRuntimeRef.current)
  }
  event(event: { type: string; session_id?: string; payload?: any }) {
    if (event.type === 'oxlyc.provider-activity') {
      if (event.session_id !== this.$state.get().storedSessionId && event.session_id !== this.$runtime.get()) return
      this.$providerActivity.set(event.payload?.activity || null)
      // A snapshot that started before this event must not erase live status.
      ++this.version
      if (!event.payload?.activity) this.$execution.set({ phase: 'waiting', updatedAt: Date.now() })
      return
    }
    if (event.session_id !== this.$runtime.get()) return
    const payload = event.payload || {}
    if (event.type === 'oxlyc.model-sync') { this.acceptModelSync(payload); return }
    if (event.type === 'server.request') { this.inputRequest(payload); return }
    if (event.type === 'request.cancel') {
      handleInputRequestEvent({ event, payload, sessionId: event.session_id, occurredAt: Date.now() / 1000,
        deps: { updateSessionState: (_id: string, updater: (state: ClientSessionState) => ClientSessionState) => this.update(updater),
          // This adapter applies each delta immediately; no queued batch remains.
          flushQueuedDeltas: () => {},
          upsertToolCall: this.upsertTool } } as any)
      return
    }
    if (event.type === 'message.start') {
      if (this.$state.get().interrupted) return
      this.$execution.set({ phase: 'waiting', updatedAt: Date.now() })
      this.update(state => ({ ...state, busy: true, turnLive: true, awaitingResponse: true, interrupted: false, turnStartedAt: state.turnStartedAt || Date.now() }))
    } else if (event.type === 'message.delta') {
      this.$execution.set({ phase: 'responding', updatedAt: Date.now() })
      this.assistant(parts => appendAssistantTextPart(parts, String(payload.text || '')))
    } else if (event.type === 'reasoning.delta') {
      this.$execution.set({ phase: 'reasoning', updatedAt: Date.now() })
      this.assistant(parts => appendReasoningPart(parts, String(payload.text || '')))
    }
    else if (event.type === 'tool.start' || event.type === 'tool.complete') {
      this.$providerActivity.set(null)
      this.upsertTool(event.session_id!, payload, event.type === 'tool.start' ? 'running' : 'complete')
      const running = this.$state.get().messages.at(-1)?.parts.filter(part => part.type === 'tool-call' && part.completedAt === undefined) || []
      this.$execution.set({ phase: running.length ? 'tool' : 'waiting', updatedAt: Date.now(),
        tool: running.map(part => part.type === 'tool-call' ? part.toolName : '').join('、') })
      // Match the native stream handler: tool completion resolves blocking input.
      if (event.type === 'tool.complete') this.update(state => state.needsInput ? { ...state, needsInput: false } : state)
    }
    else if (event.type === 'message.interim') {
      this.assistant(parts => mergeFinalAssistantText(parts, String(payload.text || '')))
      this.update(state => ({ ...state, streamId: null }))
    } else if (event.type === 'message.complete') {
      this.$providerActivity.set(null)
      this.assistant(parts => mergeFinalAssistantText(parts, localizeTurnFailureNotice(String(payload.text || ''))), true)
      if (payload.error || payload.status === 'error') this.$error.set(localizeTurnFailureNotice(String(payload.error || payload.message || '回复失败')))
      refreshBotRoster()
      window.setTimeout(() => { void this.refresh(); refreshBotRoster() }, 300)
    } else if (event.type === 'session.info') {
      if (payload.modelSync) this.$modelSync.set(payload.modelSync)
      if (payload.desktop_protocol === 'hermes-gateway-v1' || payload.lazy !== true) this.modelReady.set(true)
      if ('oxlyc_provider_activity' in payload) this.$providerActivity.set(payload.oxlyc_provider_activity)
      this.update(state => ({ ...state, ...sessionInfoStatePatch(payload), storedSessionId: payload.stored_session_id || state.storedSessionId }))
      if (payload.running === false && this.$state.get().busy) void this.refresh()
    } else if (event.type === 'error') {
      this.$providerActivity.set(null)
      // A completed failed build may be recovered by Hermes' explicit-provider
      // switch. Do not keep the picker waiting forever on an invalid old route.
      this.modelReady.set(true)
      this.$error.set(localizeTurnFailureNotice(String(payload.message || payload.error || '回复失败')))
      this.update(state => ({ ...state, busy: false, awaitingResponse: false, turnLive: false }))
      refreshBotRoster()
    }
  }
  submit = async (text: string, options?: SubmitTextOptions) => {
    const runtime = this.$runtime.get()
    if (!runtime || this.$state.get().busy) return false
    // The native composer clears its draft before dispatch and supplies the
    // captured attachments through SubmitTextOptions (also for queued sends).
    const attachments = options?.attachments ?? this.attachments.$attachments.get()
    if (attachments.some(item => item.uploadState)) { this.$error.set('请等待附件上传完成后发送。'); return false }
    const refs = attachments.map(item => item.refText).filter(Boolean)
    const prompt = [refs.join('\n'), text.trim()].filter(Boolean).join('\n\n')
    if (!prompt) return false
    this.$error.set('')
    this.$providerActivity.set(null)
    this.$execution.set({ phase: 'waiting', updatedAt: Date.now() })
    const userId = crypto.randomUUID()
    this.update(state => ({ ...state, messages: [...state.messages, { id: userId, role: 'user', parts: [textPart(prompt)] }], busy: true, awaitingResponse: true, interrupted: false, turnStartedAt: Date.now() }))
    try {
      await this.rpc(this.profile, 'prompt.submit', { session_id: runtime, text: prompt })
      refreshBotRoster()
      this.attachments.removeOccurrences(attachments)
      void this.refresh()
      return true
    } catch (error) {
      this.$error.set(`${error instanceof Error ? error.message : String(error)}。请先重新读取会话再决定是否重发。`)
      // Submission may have reached the backend. Preserve the visible authored text and never replay it automatically.
      this.update(state => ({ ...state, busy: false, awaitingResponse: false }))
      void this.refresh()
      return false
    }
  }
  steer = async (rawText: string) => {
    const text = rawText.trim()
    const runtime = this.$runtime.get()
    if (!text || !runtime) return false
    const userId = crypto.randomUUID()
    this.$error.set('')
    // Match the official visible redirect: seal the current output, show the
    // correction immediately, and let later deltas appear below it.
    this.update(state => appendMidTurnUserMessage(state, { id: userId, role: 'user', parts: [textPart(text)] }))
    try {
      const result = await this.rpc<{ status?: string }>(this.profile, 'session.redirect', { session_id: runtime, text })
      if (result?.status === 'redirected' || result?.status === 'queued') {
        if (result.status === 'queued') this.update(state => {
          const message = state.messages.find(item => item.id === userId)
          return message ? { ...state, messages: [...state.messages.filter(item => item.id !== userId), message] } : state
        })
        refreshBotRoster()
        return true
      }
    } catch (error) {
      this.$error.set(error instanceof Error ? error.message : String(error))
    }
    // Returning false lets the official composer retain these words in its
    // owning session's queue instead of silently treating them as received.
    this.update(state => ({ ...state, messages: state.messages.filter(item => item.id !== userId) }))
    return false
  }
  cancel = (): Promise<void> => {
    const runtime = this.$runtime.get()
    if (!runtime || this.disposed) return Promise.resolve()
    if (this.cancelWork) return this.cancelWork
    const work = this.interrupt(runtime)
    this.cancelWork = work
    void work.finally(() => { if (this.cancelWork === work) this.cancelWork = null })
    return work
  }
  private async interrupt(runtime: string): Promise<void> {
    this.$error.set('')
    try {
      // Reuse the native bounded recovery; a stale runtime must resolve through
      // this chat's durable ID and profile, never the newly selected BOT.
      const { sessionId } = await withSessionNotFoundResume(runtime, this.$state.get().storedSessionId || this.stored,
        liveId => this.rpc(this.profile, 'session.interrupt', { session_id: liveId }), {
          requestGateway: this.gateway.request.bind(this.gateway), resolveProfile: async () => this.profile,
          onRecovered: liveId => { this.$runtime.set(liveId); this.update(state => ({ ...state })) },
          driftReason: () => this.disposed ? 'chat disposed' : null,
        })
      markSessionRecentlyInterrupted(sessionId)
      this.$error.set('')
      this.$providerActivity.set(null)
      this.update(state => ({ ...state, messages: finalizeStoppedMessages(state.messages, state.streamId),
        interrupted: true, busy: false, awaitingResponse: false, streamId: null, pendingBranchGroup: null,
        needsInput: false, turnLive: false, turnStartedAt: null }))
      for (const id of new Set([runtime, sessionId])) {
        clearSessionTodos(id); clearSessionSubagents(id); resetSessionBackground(id)
        setSessionDraftingTool(id, ''); setSessionCompacting(id, false)
        clearAllPrompts(id); clearClarifyRequest(undefined, id)
      }
      refreshBotRoster()
      // The native completion event/regular reconciliation settles backend
      // wind-down. An immediate resume can reapply its still-running snapshot.
    } catch (error) {
      this.$error.set(`停止失败：${error instanceof Error ? error.message : String(error)}`)
      notifyError(error, '停止失败')
    }
  }
  attach = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) throw new Error('单个附件请小于 20 MB')
    const id = crypto.randomUUID()
    this.attachments.add({ id, kind: file.type.startsWith('image/') ? 'image' : 'file', label: file.name, uploadState: 'uploading' })
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file) })
      const image = file.type.startsWith('image/')
      const result: any = await this.rpc(this.profile, image ? 'image.attach_bytes' : 'file.attach',
        { session_id: this.$runtime.get(), ...(image ? { content_base64: dataUrl.split(',')[1], filename: file.name } : { data_url: dataUrl, name: file.name }) })
      const refText = result.ref_text || (image && result.path ? `@image:"${result.path}"` : '')
      if (!result.attached || !refText) throw new Error(result.message || '附件未保存成功')
      const staged = this.attachments.$attachments.get().find(item => item.id === id)
      if (staged) this.attachments.update({ ...staged, uploadState: undefined, refText, path: result.path })
    } catch (error) { this.attachments.setUploadState(id, 'error'); throw error }
  }
  dispose() { this.disposed = true }
}

export function openNativeChat(profile: string, stored: string, snapshot: ChatSnapshot, rpc: Rpc) {
  const key = JSON.stringify([profile, stored])
  let chat = chats.get(key)
  if (!chat) { chat = new NativeChatSession(profile, stored, rpc); chats.set(key, chat) }
  chat.activate(snapshot)
  return chat
}
export function cachedNativeChat(profile: string, stored: string) {
  return chats.get(JSON.stringify([profile, stored]))
}
export function nativeChatEvent(profile: string, event: Parameters<NativeChatSession['event']>[0]) {
  for (const chat of chats.values()) if (chat.profile === profile) chat.event(event)
}
export function deactivateNativeChat() {
  activeChat = null
  activeRuntimeRef.current = null
  $activeSessionId.set(null); $selectedStoredSessionId.set(null); $busy.set(false); $awaitingResponse.set(false)
}

export function NativeDirectChat({ chat, openProfile }: { chat: NativeChatSession; openProfile?: (profile: string) => void }) {
  const { data } = useRoster()
  const bot = data?.profiles?.find(row => row.name === chat.profile && row.connectionId === 'local')
  const error = useStore(chat.$error)
  const agentReplies = useStore(chat.$agentReplies)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) void chat.refresh() }, 10_000)
    return () => clearInterval(timer)
  }, [chat])
  const attachFiles = async (files: File[]) => {
    try { for (const file of files) await chat.attach(file); return true }
    catch (error) { notifyError(error, '附件上传失败'); return false }
  }
  const insert = (text: string) => requestComposerInsert(text, { mode: 'inline', target: `tile:${chat.stored}` })
  const pickFiles = (images = false) => { if (input.current) { input.current.accept = images ? 'image/*' : ''; input.current.click() } }
  const pickFolders = async () => {
    try {
      for (const path of await pickBotFolders()) chat.attachments.add({ id: `folder:${path}`, kind: 'folder',
        label: path.split(/[\\/]/).filter(Boolean).at(-1) || path, path, refText: `@folder:${formatRefValue(path)}` })
    } catch (error) { notifyError(error, '添加文件夹失败') }
  }
  const unsupportedEdit = async () => { notifyError(new Error('请在当前对话中发送修订要求。'), '此入口暂不重写历史消息') }
  return <BotModelControls chat={chat}>{({ menu, reasoningMenu, status }) => <div className="flex h-full min-h-0 flex-col" data-oxlyc-native-chat>
    <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
      <span className="shrink-0" data-oxlyc-bot-title>{bot ? displayName(bot) : chat.profile}</span>
      {status}<div className="ml-auto shrink-0">{menu}</div>
    </div>
    {error ? <div role="status" className="border-b px-4 py-2 text-sm">{error}<button type="button" className="ml-3 underline" onClick={() => void chat.refresh()}>重新读取会话</button></div> : null}
    <ProviderActivityBar chat={chat} />
    <input ref={input} type="file" multiple hidden onChange={event => { void attachFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
    <div className="min-h-0 flex-1">
      <AgentReplyContext.Provider value={{ messages: agentReplies, openProfile }}><SessionViewProvider value={chat.view}><ComposerScopeProvider value={{ attachments: chat.attachments, $messages: chat.view.$messages, $awaitingInput: chat.$awaitingInput, target: `tile:${chat.stored}` }}><ComposerSurfaceProvider value={`oxlyc:${chat.profile}:${chat.stored}`}>
        <ChatView gateway={chat.gateway} modelOptionsProfile={chat.profile} requestModelOptionsForOwner={botModelRequest(chat)} reasoningMenuContent={reasoningMenu}
          onToggleSelectedPin={() => {}} onDeleteSelectedSession={() => {}} onCancel={chat.cancel} onAddContextRef={insert} onAddUrl={insert}
          onAttachImageBlob={blob => attachFiles([new File([blob], 'image.png', { type: blob.type || 'image/png' })])}
          onAttachDroppedItems={items => attachFiles(items.map(item => item.file).filter((file): file is File => Boolean(file)))}
          onPasteClipboardImage={async options => { try { const file = await readBotClipboardImage(); if (!file) { if (!options?.silent) notifyError(new Error('剪贴板中没有图片'), '粘贴图片'); return false } await chat.attach(file); return true } catch (error) { if (!options?.silent) notifyError(error, '读取剪贴板失败'); return false } }}
          onPickFiles={() => pickFiles()} onPickFolders={() => void pickFolders()} onPickImages={() => pickFiles(true)}
          onRemoveAttachment={id => { chat.attachments.remove(id) }} onSteer={chat.steer}
          onSubmit={chat.submit} onThreadMessagesChange={() => {}} onEdit={unsupportedEdit} onReload={unsupportedEdit} onRetryResume={() => void chat.refresh()} />
      </ComposerSurfaceProvider></ComposerScopeProvider></SessionViewProvider></AgentReplyContext.Provider>
    </div>
  </div>}</BotModelControls>
}
