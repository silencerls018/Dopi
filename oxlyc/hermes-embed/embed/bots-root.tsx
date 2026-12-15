import '../styles.css'
import './group-layout.css'
import type { ReactNode } from 'react'
import type { HermesApiRequest } from '@/global'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { HashRouter } from 'react-router'
import { atom, host, type PluginContext } from '@hermes/plugin-sdk'
import { computed } from 'nanostores'
import { RootErrorBoundary } from '@/components/error-boundary'
import { HapticsProvider } from '@/components/haptics-provider'
import { RootTooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm-host'
import { NotificationStack } from '@/components/notifications'
import { I18nProvider } from '@/i18n'
import { registerPluginLocales, translatePlugin } from '@/i18n/plugin-i18n'
import { queryClient } from '@/lib/query-client'
import { BOTS_LOCALES } from '@/plugins/hermes-bots/i18n'
import { setPluginCtx } from '@/plugins/hermes-bots/shared'
import { migrateBotMeta, ROSTER_KEY } from '@/plugins/hermes-bots/data'
import { loadBotSections } from '@/plugins/hermes-bots/user-sections'
import { startFaceClock, stopFaceClock } from '@/plugins/hermes-bots/avatar'
import { $selectedRosterKey, $selectedRosterHydrated, $botsPaneVisible, parseRosterKey } from '@/plugins/hermes-bots/bot-state'
import { $groupChats, assignLegacyThreads, pullGroupChatServerState, scheduleGroupChatServerSync, stopGroupChatServerSync, setGroupChatSyncDisposed } from '@/plugins/hermes-bots/group-chat'
import { installEmbeddedBotFileBridge, requestParent } from './parent-bridge'
import { stopGroupThread } from '@/plugins/hermes-bots/group-rounds'
import { BotsApp } from './bots-view'
import { openNativeChat, cachedNativeChat, nativeChatEvent, deactivateNativeChat, type ChatSnapshot, type NativeChatSession } from './native-chat-session'
import { $activeSessionId as $nativeActiveSessionId, $busy as $nativeBusy, $gatewayState as $nativeGatewayState } from '@/store/session'
import { installBotCapabilityGateway } from './bot-capability-gateway'
import { botModelSetupNotice, botRpcError } from './bot-model-setup-notice'
import { createBotSessionOpener } from './bot-session-open'

type GatewayEvent = Parameters<typeof nativeChatEvent>[1]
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
  let result: unknown
  try {
    result = await read
    const failure = (result as { __oxlycRpcError?: Parameters<typeof botRpcError>[0] } | null)?.__oxlycRpcError
    if (failure) throw botRpcError(failure)
    // The project gateway is also the group authority. Its readiness cannot
    // depend on activating a single-bot chat first.
    $nativeGatewayState.set('open')
  } catch (error) {
    if (tracksOpening && requestGeneration === dmOpen && $opening.get()?.profile === profile && (method === 'session.resume' || method === 'session.list')) {
      $opening.set({ profile, error: error instanceof Error ? error.message : String(error) })
    }
    throw error
  }
  if (method === 'profiles.list') {
    const roster = result as { profiles?: { name: string }[] } | null
    if (Array.isArray(roster?.profiles)) roster.profiles = roster.profiles.map(bot => localOwner(bot))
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

function showWorkspace(workspace: EmbeddedWorkspace | null) {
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

const botWorkspace = {
  $workspace, $dm, $chatTabs, $opening, creationSurface, initialCreationProfile,
  beginBotOpen, startNewBotChat, selectChatTab, closeChatTab, showWorkspace, refreshBotsEmbed,
}
export type BotWorkspace = typeof botWorkspace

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
  const initialRosterKey = String(prepared.storage['selected-roster-bot-v1'] || '')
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
  const rooms = storage.get('group-chats', {}) as ReturnType<typeof $groupChats.get>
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
      const state = gatewayEvent.payload?.state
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
  createRoot(document.getElementById('root')!).render(<RootErrorBoundary><QueryClientProvider client={queryClient}><I18nProvider configClient={null} initialLocale="zh"><HapticsProvider><RootTooltipProvider><HashRouter useTransitions={false}><BotsApp actions={botWorkspace} initialRosterKey={initialRosterKey} /><ConfirmHost /><NotificationStack /></HashRouter></RootTooltipProvider></HapticsProvider></I18nProvider></QueryClientProvider></RootErrorBoundary>)
  window.parent.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'ready' }, '*')
}
