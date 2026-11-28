import '../styles.css'
import './group-layout.css'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { HermesApiRequest } from '@/global'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { HashRouter } from 'react-router'
import { atom, Codicon, host, useValue, type PluginContext } from '@hermes/plugin-sdk'
import { computed } from 'nanostores'
import { RootErrorBoundary } from '@/components/error-boundary'
import { HapticsProvider } from '@/components/haptics-provider'
import { RootTooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm-host'
import { NotificationStack } from '@/components/notifications'
import { SessionPickerDialog } from '@/components/session-picker'
import { PaneTab, PaneTabLabel, PaneTabStrip, PaneStripGlyph } from '@/components/ui/pane-tab'
import { useActiveTabVisible } from '@/components/pane-shell/tree/renderer/tab-strip-scroll'
import { chatMessageText } from '@/lib/chat-messages'
import { I18nProvider } from '@/i18n'
import { registerPluginLocales, translatePlugin } from '@/i18n/plugin-i18n'
import { queryClient } from '@/lib/query-client'
import { BotsPane } from '@/plugins/hermes-bots/roster-pane'
import { displayName } from '@/plugins/hermes-bots/labels'
import { BOTS_LOCALES } from '@/plugins/hermes-bots/i18n'
import { setPluginCtx } from '@/plugins/hermes-bots/shared'
import { botRosterKey, migrateBotMeta, ROSTER_KEY, useRoster } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { loadBotSections } from '@/plugins/hermes-bots/user-sections'
import { startFaceClock, stopFaceClock } from '@/plugins/hermes-bots/avatar'
import { $selectedRosterKey, $selectedRosterHydrated, $botsPaneVisible, parseRosterKey } from '@/plugins/hermes-bots/bot-state'
import { $groupChats, assignLegacyThreads, pullGroupChatServerState, scheduleGroupChatServerSync, stopGroupChatServerSync, setGroupChatSyncDisposed } from '@/plugins/hermes-bots/group-chat'
import { installEmbeddedBotFileBridge, requestParent } from './parent-bridge'
import { EmbeddedFilePreview } from './file-preview'
import { stopGroupThread } from '@/plugins/hermes-bots/group-rounds'
import { NativeDirectChat, openNativeChat, cachedNativeChat, nativeChatEvent, deactivateNativeChat, type ChatSnapshot, type NativeChatSession } from './native-chat'
import { $activeSessionId as $nativeActiveSessionId, $busy as $nativeBusy, $gatewayState as $nativeGatewayState } from '@/store/session'
import { installBotCapabilityGateway } from './bot-capability-gateway'
import { botModelSetupNotice, botRpcError } from './bot-model-setup-notice'
import { createBotSessionOpener } from './bot-session-open'

type GatewayEvent = { type: string; session_id?: string; payload?: unknown }
type EmbeddedWorkspace = { id: string; title: string; render: () => ReactNode }
const $workspace = atom<EmbeddedWorkspace | null>(null)
const workspacePanes = new Map<string, EmbeddedWorkspace>()
const $dm = atom<NativeChatSession | null>(null)
// Presentation only: native sessions, transcripts and composer scopes remain
// authoritative. This iframe belongs to one project and is remounted on switch.
const $chatTabs = atom<NativeChatSession[]>([])
const $opening = atom<null | { profile: string; error?: string }>(null)
const canonicalChats = new Map<string, NativeChatSession>()
const $profile = atom('oxlyc')
const $focusedProfile = atom<string | null>(null)
const $focusedStored = atom<string | null>(null)
const $activeSession = $nativeActiveSessionId
const listeners = new Map<string, Set<(event: GatewayEvent) => void>>()
let dmOpen = 0
let initialRosterKey = ''
const reads = new Map<string, Promise<unknown>>()
const newChats = new Set<string>()
const creationSurface = new URLSearchParams(window.location.search).get('surface') === 'creation'
const initialCreationProfile = creationSurface ? new URLSearchParams(window.location.search).get('profile') : null
function localOwner<T extends { name: string }>(bot: T) {
  return { ...bot, sourceScoped: true, connectionId: 'local', connectionKind: 'local', route: { connectionId: 'local', mode: 'local', profile: bot.name, targetProfile: bot.name } }
}
async function rpc<T>(profile: string, method: string, params: Record<string, unknown> = {}, timeoutMs?: number, tracksOpening = true): Promise<T> {
  const requestGeneration = dmOpen
  // Coalesce only simultaneous reads. The canonical title registry is checked
  // afresh on every navigation; a cached id never replaces that lookup.
  const key = JSON.stringify([profile, method, params, timeoutMs])
  const coalesce = method === 'session.resume' || (method === 'session.list' && params.title === 'Bot Chat')
  let read = coalesce ? reads.get(key) : undefined
  if (!read) {
    read = requestParent('bots', { kind: 'rpc', profile, method, params, timeoutMs })
    if (coalesce) {
      reads.set(key, read)
      void read.finally(() => { if (reads.get(key) === read) reads.delete(key) }).catch(() => undefined)
    }
  }
  let result: any
  try {
    result = await read
    if (result?.__oxlycRpcError) throw botRpcError(result.__oxlycRpcError)
    // The project gateway is also the group authority. Its readiness cannot
    // depend on activating a single-bot chat first.
    $nativeGatewayState.set('open')
  } catch (error) {
    if (tracksOpening && requestGeneration === dmOpen && $opening.get()?.profile === profile && (method === 'session.resume' || method === 'session.list')) {
      $opening.set({ profile, error: error instanceof Error ? error.message : String(error) })
    }
    throw error
  }
  if (method === 'profiles.list' && Array.isArray(result?.profiles)) {
    result.profiles = result.profiles.map((bot: any) => localOwner(bot))
  }
  return result as T
}

function showChat(chat: NativeChatSession) {
  if (!$chatTabs.get().includes(chat)) $chatTabs.set([...$chatTabs.get(), chat])
  chat.activate()
  $dm.set(chat)
  $focusedProfile.set(chat.profile)
  $focusedStored.set(chat.$state.get().storedSessionId || chat.stored)
  if (creationSurface) window.parent.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'active-bot-profile', profile: chat.profile }, '*')
}

function showWorkspace(workspace: EmbeddedWorkspace) {
  ++dmOpen
  deactivateNativeChat()
  $opening.set(null); $focusedStored.set(null); $focusedProfile.set(null); $dm.set(null)
  $workspace.set(workspace)
}

function selectChatTab(chat: NativeChatSession) {
  void host.openSession(chat.stored, { profile: chat.profile }).catch(error => host.notifyError(error, '打开聊天失败'))
}

function closeChatTab(chat: NativeChatSession) {
  const tabs = $chatTabs.get(), index = tabs.indexOf(chat)
  const remaining = tabs.filter(tab => tab !== chat)
  $chatTabs.set(remaining)
  // Closing UI never stops a turn or deletes/archives a native session.
  if ($dm.get() !== chat) return
  ++dmOpen
  $opening.set(null)
  const next = remaining[Math.min(index, remaining.length - 1)]
  if (next) selectChatTab(next)
  else { deactivateNativeChat(); $dm.set(null); $focusedProfile.set(null); $focusedStored.set(null) }
}

function ChatTab({ chat, active, label }: { chat: NativeChatSession; active: boolean; label: string }) {
  const state = useValue(chat.$state)
  const title = useValue(chat.$title)
  const preview = state.messages.find(message => message.role === 'user')
  const caption = title === 'Bot Chat' ? '主聊天' : title || (preview && chatMessageText(preview)) || '新聊天'
  const name = `${label} · ${caption}`
  return <PaneTab active={active} onClose={() => closeChatTab(chat)} data-tree-tab={`${chat.profile}:${chat.stored}`}>
    <PaneTabLabel as="button" role="tab" aria-selected={active} title={name} onClick={() => selectChatTab(chat)}>{name}</PaneTabLabel>
  </PaneTab>
}

function beginBotOpen(profile: string) {
  ++dmOpen
  deactivateNativeChat()
  $workspace.set(null); $dm.set(null); $focusedStored.set(null); $focusedProfile.set(profile)
  $opening.set({ profile })
  // Show the previously loaded view immediately, then let the official
  // registry resolution and force-resume reconcile current history/config.
  const cached = canonicalChats.get(profile)
  if (cached) showChat(cached)
}

/** Create a native side conversation. Never retitle/reset the canonical Bot Chat. */
async function startNewBotChat(profile: string): Promise<void> {
  if (newChats.has(profile)) return
  newChats.add(profile)
  const generation = ++dmOpen
  $opening.set({ profile })
  try {
    const snapshot = await rpc<ChatSnapshot>(profile, 'session.create', { profile })
    const stored = snapshot.stored_session_id || snapshot.session_id
    if (!stored) throw new Error('Hermes 未返回新聊天的会话编号')
    void queryClient.invalidateQueries({ queryKey: ROSTER_KEY })
    void queryClient.invalidateQueries({ queryKey: ['session-picker', 'sessions'] })
    if (generation !== dmOpen) return
    $workspace.set(null)
    showChat(openNativeChat(profile, stored, snapshot, rpc))
    $opening.set(null)
  } catch (error) {
    if (generation === dmOpen) {
      $opening.set(null)
      host.notifyError(error, '新聊天创建失败，原聊天已保留')
    }
  } finally { newChats.delete(profile) }
}

function BotsApp() {
  const { data } = useRoster()
  const initialized = useRef(false)
  const interacted = useRef(false)
  const workspace = useValue($workspace)
  const dm = useValue($dm)
  const tabs = useValue($chatTabs)
  const tabList = useRef<HTMLDivElement>(null)
  useActiveTabVisible(tabList, dm ? `${dm.profile}:${dm.stored}` : '', { enabled: true, last: tabs.at(-1) === dm, tabCount: tabs.length })
  const opening = useValue($opening)
  const [historyOpen, setHistoryOpen] = useState(false)
  const openHistory = () => {
    queryClient.removeQueries({ queryKey: ['session-picker', 'sessions'] })
    setHistoryOpen(true)
  }
  const resumeHistory = (stored: string) => {
    // The official picker returns a durable id; its native listing supplies the
    // owner. Resolve that owner before opening, never use the foreground bot.
    const listing = queryClient.getQueryData<{ sessions: { id: string; profile?: string }[] }>(['session-picker', 'sessions'])
    const matches = listing?.sessions.filter(row => row.id === stored) || []
    if (matches.length !== 1 || !matches[0].profile) {
      host.notifyError(new Error('无法确定聊天所属的机器人，请重新打开聊天记录'), '打开聊天失败')
      return
    }
    void host.openSession(stored, { profile: matches[0].profile }).catch(error => host.notifyError(error, '打开聊天失败'))
  }
  useEffect(() => {
    if (initialized.current || !data?.profiles?.length) return
    initialized.current = true
    // The roster's own hydration may seat a presentation-only selection.
    // That is not a user navigation and must not suppress the first open.
    if (interacted.current || $workspace.get() || $dm.get()) return
    const bot = (initialCreationProfile ? data.profiles.find(row => row.name === initialCreationProfile) : undefined)
      || data.profiles.find(row => botRosterKey(row) === initialRosterKey)
      || data.profiles.find(row => row.name === 'film-director') || data.profiles[0]
    beginBotOpen(bot.name)
    void openRosterBot(bot).then(opened => {
      if (!opened && $opening.get()?.profile === bot.name && !$opening.get()?.error) $opening.set({ profile: bot.name, error: '聊天暂时未能打开，请重试。' })
    })
  }, [data])
  const retry = () => {
    if (opening?.profile) openReplyProfile(opening.profile)
  }
  const selected = Boolean(workspace || dm || opening)
  const openingBot = data?.profiles?.find(bot => bot.name === opening?.profile && bot.connectionId === 'local')
  const openingTitle = openingBot ? displayName(openingBot) : opening?.profile
  const pendingProfile = useRef<string | null>(null)
  const openReplyProfile = useCallback((profile: string) => {
    if ($dm.get()?.profile === profile && !$opening.get()) return
    if ($opening.get()?.profile === profile && !$opening.get()?.error) return
    interacted.current = true
    const bot = data?.profiles?.find(row => row.name === profile && row.connectionId === 'local')
    pendingProfile.current = bot ? null : profile
    beginBotOpen(profile)
    if (bot) { void openRosterBot(bot); return }
    // Parent readiness can precede the first roster; newly added roles also arrive later.
    void refreshBotsEmbed().catch(error => {
      if (pendingProfile.current === profile) $opening.set({ profile, error: String(error) })
    })
  }, [data])
  useEffect(() => {
    const profile = pendingProfile.current
    if (!profile || !data?.profiles?.length) return
    const bot = data.profiles.find(row => row.name === profile && row.connectionId === 'local')
    if (!bot) { $opening.set({ profile, error: '未找到此角色的 BOT，请刷新后重试。' }); return }
    pendingProfile.current = null
    beginBotOpen(profile)
    void openRosterBot(bot)
  }, [data])
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source === window.parent && event.data?.channel === 'oxlyc-hermes-capabilities'
        && event.data.kind === 'open-bot-profile' && typeof event.data.profile === 'string') openReplyProfile(event.data.profile)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [openReplyProfile])
  return <div className={`grid h-dvh min-h-0 grid-cols-1 bg-background text-foreground ${creationSurface ? '' : 'md:grid-cols-[minmax(230px,320px)_minmax(0,1fr)]'}`} data-oxlyc-hermes-bots data-oxlyc-creation-bot={creationSurface || undefined}>
    {!creationSurface && <aside onPointerDownCapture={() => { interacted.current = true }} onKeyDownCapture={() => { interacted.current = true }} className={`${selected ? 'hidden md:block' : 'block'} min-h-0 overflow-auto border-r`}><div className="border-b p-2"><button className="flex w-full items-center gap-2 rounded px-3 py-2 text-sm hover:bg-accent" onClick={openHistory}><Codicon name="history" />聊天记录</button></div><BotsPane /></aside>}
    <main className={`${selected ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-col overflow-hidden`}>
      {tabs.length > 0 && <PaneTabStrip listRef={tabList} data-oxlyc-chat-tabs trailing={<>
        {dm && <PaneStripGlyph icon={<Codicon name="add" />} label="与此机器人开始新聊天" onSelect={() => { void startNewBotChat(dm.profile) }} />}
        <PaneStripGlyph icon={<Codicon name="history" />} label="聊天记录" onSelect={openHistory} />
      </>}>
        {tabs.map(chat => { const bot = data?.profiles?.find(row => row.name === chat.profile && row.connectionId === 'local'); return <ChatTab key={`${chat.profile}:${chat.stored}`} chat={chat} active={chat === dm} label={bot ? displayName(bot) : chat.profile} /> })}
      </PaneTabStrip>}
      {selected && !creationSurface ? <div className="border-b p-2 md:hidden"><button title="返回 BOT 列表" aria-label="返回 BOT 列表" className="grid size-8 place-items-center" onClick={() => { ++dmOpen; deactivateNativeChat(); $opening.set(null); $workspace.set(null); $dm.set(null); $focusedStored.set(null); $focusedProfile.set(null) }}><Codicon name="arrow-left" /></button></div> : null}
      {opening ? <div role={opening.error ? 'alert' : 'status'} className="flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm text-muted-foreground" data-oxlyc-chat-loading><span className="min-w-0 flex-1 break-words">{opening.error ? `${openingTitle}：${opening.error}` : `${dm ? '正在同步' : '正在打开'} ${openingTitle} 的聊天…`}</span>{opening.error ? <button className="shrink-0 underline" onClick={retry}>重试</button> : null}</div> : null}
      <div className="relative flex min-h-0 flex-1"><div className="min-h-0 min-w-0 flex-1" data-oxlyc-bot-workspace={workspace?.id}>{workspace ? workspace.render() : dm ? <NativeDirectChat key={`${dm.profile}:${dm.stored}`} chat={dm} openProfile={openReplyProfile} /> : <div className="grid h-full place-items-center text-sm text-muted-foreground">Hermes Bots</div>}</div><EmbeddedFilePreview /></div>
    </main>
    <SessionPickerDialog open={historyOpen} onOpenChange={setHistoryOpen} onResume={resumeHistory} activeStoredSessionId={dm?.$state.get().storedSessionId} />
  </div>
}

/** Refresh server-owned data in place. Never unmount composers: their drafts,
 * attachment scopes and native queues (including group rounds) stay alive. */
export async function refreshBotsEmbed(): Promise<void> {
  const chat = $dm.get()
  const results = await Promise.allSettled([
    chat?.refresh(true),
    queryClient.invalidateQueries({ queryKey: ROSTER_KEY }, { throwOnError: true }),
    queryClient.invalidateQueries({ queryKey: ['model-options'] }, { throwOnError: true }),
    creationSurface ? Promise.resolve() : pullGroupChatServerState(),
  ])
  const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (failed) throw failed.reason
}

type PreparedBots = { profile: string; storage: Record<string, unknown> }
let initialization: Promise<void> | null = null
export async function mountBotsEmbed(): Promise<void> {
  if (initialization) return initialization
  installEmbeddedBotFileBridge()
  const prepared = await requestParent('bots', { kind: 'prepare' }) as PreparedBots
  // A failed prepare can be retried. Once setup starts, never install a second
  // set of listeners or reset live rooms if a later initialization step fails.
  initialization ??= initializeBotsEmbed(prepared)
  return initialization
}

async function initializeBotsEmbed(prepared: PreparedBots): Promise<void> {
  $profile.set(prepared.profile)
  installBotCapabilityGateway(prepared.profile, rpc)
  initialRosterKey = String(prepared.storage['selected-roster-bot-v1'] || '')
  $selectedRosterKey.set(initialRosterKey)
  const disposeSelection = $selectedRosterKey.listen(key => { const { name } = parseRosterKey(key); if (name) beginBotOpen(name) })
  const values = new Map(Object.entries(prepared.storage))
  const storage = {
    get: (key: string, fallback?: unknown) => values.has(key) ? values.get(key) : fallback,
    set: async (key: string, value: unknown) => { values.set(key, value); await requestParent('bots', { kind: 'storage', key, value }) },
    remove: async (key: string) => { values.delete(key); await requestParent('bots', { kind: 'storage', key, remove: true }) },
  }
  Object.assign(host.state, { profile: $profile, focusedSessionProfile: $focusedProfile, focusedStoredSessionId: $focusedStored, activeSessionId: $activeSession, focusedSessionId: $activeSession, gateway: $nativeGatewayState, connectionId: atom('local'), awaitingResponse: atom(false), busy: $nativeBusy, busyBySession: atom({}) })
  const connection = { id: 'local', name: 'Oxlyc', label: 'Oxlyc', kind: 'local', status: 'connected' }
  const notify = host.notify.bind(host)
  const openModelSettings = () => {
    void requestParent('bots', { kind: 'open-model-settings' }).catch(error => host.notifyError(error, '打开模型设置失败'))
  }
  Object.assign(host, {
    notify: (input: Parameters<typeof host.notify>[0]) => notify(botModelSetupNotice(input, openModelSettings)),
    request: (method: string, params: Record<string, unknown> = {}) => rpc(String(params.profile || $profile.get()), method, params),
    requestProfile: (route: string | { profile: string; targetProfile?: string }, method: string, params: Record<string, unknown> = {}, timeoutMs?: number) => rpc(typeof route === 'string' ? route : route.targetProfile || route.profile, method, params, timeoutMs),
    newChat: (route?: null | string | { connectionId?: string; profile: string; targetProfile?: string }) => {
      const profile = typeof route === 'string' ? route : route?.targetProfile || route?.profile || $focusedProfile.get()
      if (!profile || (typeof route === 'object' && route?.connectionId && route.connectionId !== 'local')) {
        host.notifyError(new Error('请选择当前项目中的机器人'), '新聊天创建失败')
        return
      }
      void startNewBotChat(profile)
    },
    profileRoutes: async () => [], agents: undefined,
    connections: async () => [connection], activeConnectionId: () => 'local',
    retainProfile: async () => () => undefined, retainProfileSocket: async () => () => undefined,
    warmProfile: () => undefined, setWorkspaceScope: () => undefined, undismissPane: () => undefined,
    paneVisibility: (id: string) => computed($workspace, current => id === 'hermes-bots:pane' || Boolean(current && id === `plugin-workspace:${current.id}`)),
    getGateway: () => ({ request: host.request }),
    onEvent: (type: string, callback: (event: GatewayEvent) => void) => { const set = listeners.get(type) || new Set(); set.add(callback); listeners.set(type, set); return () => set.delete(callback) },
    openWorkspace: (id: string, options: { title: string; render: () => ReactNode; onClose?: () => void }) => {
      const workspace = { ...options, id }
      workspacePanes.set(`plugin-workspace:${id}`, workspace)
      showWorkspace(workspace)
      return () => {
        if (workspacePanes.get(`plugin-workspace:${id}`) === workspace) workspacePanes.delete(`plugin-workspace:${id}`)
        if ($workspace.get() === workspace) $workspace.set(null)
        options.onClose?.()
      }
    },
    // Native Screen remembers an already-open pane and reveals it on the next
    // click, including after returning to a chat. Honor that host contract.
    revealPane: (id: string) => { const workspace = workspacePanes.get(id); if (workspace) showWorkspace(workspace) },
    openSession: createBotSessionOpener(async (stored, options) => {
      const generation = ++dmOpen
      const profile = options.route?.targetProfile || options.route?.profile || options.profile || $profile.get()
      $opening.set({ profile }); $workspace.set(null)
      const cached = cachedNativeChat(profile, stored)
      if (cached) showChat(cached)
      else { deactivateNativeChat(); $dm.set(null); $focusedProfile.set(profile); $focusedStored.set(null) }
      // refresh() guards against overwriting stream deltas/optimistic submits
      // received while the read is in flight.
      // Only a failed resume means opening failed. $error also contains the
      // persisted last model-turn failure; a successfully loaded chat must stay
      // usable after a provider error (including when switching back to it).
      if (cached) {
        try { await cached.refresh(true) }
        catch (error) {
          if (generation === dmOpen) $opening.set({ profile, error: error instanceof Error ? error.message : String(error) })
          throw error
        }
      }
      else {
        const state = await rpc<ChatSnapshot>(profile, 'session.resume', { session_id: stored, profile })
        if (generation !== dmOpen) return
        showChat(openNativeChat(profile, stored, state, rpc))
      }
      if (generation !== dmOpen) return
      if (options.tabTitle === 'Bot Chat' && $dm.get()) {
        $dm.get()!.$title.set('Bot Chat')
        canonicalChats.set(profile, $dm.get()!)
      }
      $opening.set(null)
    }, cachedNativeChat, () => $profile.get()),
    listPersistedSessions: (_route: unknown, options: { profile: string; limit?: number }) => requestParent('bots', { kind: 'api', profile: prepared.profile, request: { path: `/api/profiles/sessions?${new URLSearchParams({ profile: options.profile, limit: String(options.limit || 200), min_messages: '0', archived: 'exclude' })}` } }),
    setPersistedSessionHidden: (_route: unknown, options: { sessionId: string; profile: string; hidden: boolean }) => requestParent('bots', { kind: 'api', profile: prepared.profile, request: { path: `/api/sessions/${encodeURIComponent(options.sessionId)}`, method: 'PATCH', body: { hidden: options.hidden, profile: options.profile } } }),
    deleteProfile: (profile: string | { profile: string; targetProfile?: string }) => rpc(prepared.profile, 'profiles.delete', { name: typeof profile === 'string' ? profile : profile.targetProfile || profile.profile }),
  })
  window.hermesDesktop.api = <T,>(request: HermesApiRequest) => requestParent('bots', { kind: 'api', profile: typeof request.profile === 'string' ? request.profile : $focusedProfile.get() || prepared.profile, request }) as Promise<T>
  Object.assign(window.hermesDesktop, { getProfileRoutes: async () => [], connections: { list: async () => ({ connections: [connection] }), onChanged: () => () => undefined } })
  const zh = BOTS_LOCALES.zh || {}
  const locales = { ...BOTS_LOCALES, zh: { ...zh,
    bot: { ...(zh.bot as Record<string, unknown>), newChatWith: '与此机器人开始新聊天' },
    screen: { ...(zh.screen as Record<string, unknown>), menu: '查看机器人桌面',
      unsupportedTitle: '当前运行环境不支持机器人桌面',
      unsupportedBody: 'Hermes 原生虚拟桌面需要 Linux 运行环境；Windows 和 macOS 本机运行时无法提供此功能。' },
  } }
  const disposeLocales = registerPluginLocales('hermes-bots', locales)
  setPluginCtx({ storage, i18n: { t: (key: string, ...args: unknown[]) => translatePlugin('hermes-bots', 'zh', key, args) }, register: () => () => undefined, onDispose: () => undefined } as unknown as PluginContext)
  loadBotSections()
  await migrateBotMeta(storage as PluginContext['storage'])
  const rooms = storage.get('group-chats', {}) as Record<string, any>
  $groupChats.set(Object.fromEntries(Object.entries(rooms).filter(([, room]) => room && Array.isArray(room.log)).map(([name, room]) => [name, { ...room, members: (room.members || []).map(localOwner), log: assignLegacyThreads(room.log), epoch: 0, running: false }])))
  $selectedRosterHydrated.set(true); $botsPaneVisible.set(true)
  const reportGroupWork = () => {
    if (creationSurface) return
    void requestParent('bots', { kind: 'work-state', running: Object.values($groupChats.get()).some(room => room.running) }).catch(() => undefined)
  }
  const disposeGroupWork = $groupChats.listen(reportGroupWork)
  reportGroupWork()
  setGroupChatSyncDisposed(false)
  startFaceClock()
  if (!creationSurface) void pullGroupChatServerState().then(() => scheduleGroupChatServerSync($groupChats.get())).catch(error => host.notifyError(error, '群聊同步失败'))
  const receive = (event: MessageEvent) => {
    if (event.source !== window.parent || event.data?.channel !== 'oxlyc-hermes-capabilities' || event.data?.kind !== 'gateway-event') return
    const gatewayEvent = event.data.payload.event as GatewayEvent
    if (gatewayEvent.type === 'oxlyc.connection-state') {
      const state = (gatewayEvent.payload as { state?: string })?.state
      if (state === 'open' || state === 'closed' || state === 'connecting' || state === 'error' || state === 'idle') $nativeGatewayState.set(state)
    }
    nativeChatEvent(event.data.payload.profile, gatewayEvent)
    for (const callback of listeners.get(gatewayEvent.type) || []) callback(gatewayEvent)
  }
  window.addEventListener('message', receive)
  window.addEventListener('pagehide', () => {
    if (!creationSurface) for (const [name, room] of Object.entries($groupChats.get())) if (room.running) void stopGroupThread(name, null)
    disposeGroupWork()
    disposeSelection()
    if (!creationSurface) void requestParent('bots', { kind: 'work-state', running: false }).catch(() => undefined)
    stopFaceClock(); stopGroupChatServerSync(); disposeLocales(); window.removeEventListener('message', receive)
  }, { once: true })
  createRoot(document.getElementById('root')!).render(<RootErrorBoundary><QueryClientProvider client={queryClient}><I18nProvider configClient={null} initialLocale="zh"><HapticsProvider><RootTooltipProvider><HashRouter useTransitions={false}><BotsApp /><ConfirmHost /><NotificationStack /></HashRouter></RootTooltipProvider></HapticsProvider></I18nProvider></QueryClientProvider></RootErrorBoundary>)
  window.parent.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'ready' }, '*')
}
