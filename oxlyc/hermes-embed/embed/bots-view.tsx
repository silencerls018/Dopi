import { useCallback, useEffect, useRef, useState } from 'react'
import { Codicon, host, useValue } from '@hermes/plugin-sdk'
import { SessionPickerDialog } from '@/components/session-picker'
import { PaneTab, PaneTabLabel, PaneTabStrip, PaneStripGlyph } from '@/components/ui/pane-tab'
import { useActiveTabVisible } from '@/components/pane-shell/tree/renderer/tab-strip-scroll'
import { chatMessageText } from '@/lib/chat-messages'
import { queryClient } from '@/lib/query-client'
import { BotsPane } from '@/plugins/hermes-bots/roster-pane'
import { displayName } from '@/plugins/hermes-bots/labels'
import { botRosterKey, useRoster } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { EmbeddedFilePreview } from './file-preview'
import { NativeDirectChat } from './native-chat'
import type { NativeChatSession } from './native-chat-session'
import type { BotWorkspace } from './bots-root'

function ChatTab({ chat, active, label, actions }: { actions: BotWorkspace; chat: NativeChatSession; active: boolean; label: string }) {
  const state = useValue(chat.$state)
  const title = useValue(chat.$title)
  const preview = state.messages.find(message => message.role === 'user')
  const caption = title === 'Bot Chat' ? '主聊天' : title || (preview && chatMessageText(preview)) || '新聊天'
  const name = `${label} · ${caption}`
  return <PaneTab active={active} onClose={() => actions.closeChatTab(chat)} data-tree-tab={`${chat.profile}:${chat.stored}`}>
    <PaneTabLabel as="button" role="tab" aria-selected={active} title={name} onClick={() => actions.selectChatTab(chat)}>{name}</PaneTabLabel>
  </PaneTab>
}

export function BotsApp({ actions, initialRosterKey }: { actions: BotWorkspace; initialRosterKey: string }) {
  const { $workspace, $dm, $chatTabs, $opening, creationSurface, initialCreationProfile,
    beginBotOpen, startNewBotChat, refreshBotsEmbed } = actions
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
  }, [data, $workspace, $dm, $opening, initialCreationProfile, initialRosterKey, beginBotOpen])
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
  }, [data, $dm, $opening, beginBotOpen, refreshBotsEmbed])
  useEffect(() => {
    const profile = pendingProfile.current
    if (!profile || !data?.profiles?.length) return
    const bot = data.profiles.find(row => row.name === profile && row.connectionId === 'local')
    if (!bot) { $opening.set({ profile, error: '未找到此角色的 BOT，请刷新后重试。' }); return }
    pendingProfile.current = null
    beginBotOpen(profile)
    void openRosterBot(bot)
  }, [data, $opening, beginBotOpen])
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
        {tabs.map(chat => { const bot = data?.profiles?.find(row => row.name === chat.profile && row.connectionId === 'local'); return <ChatTab actions={actions} key={`${chat.profile}:${chat.stored}`} chat={chat} active={chat === dm} label={bot ? displayName(bot) : chat.profile} /> })}
      </PaneTabStrip>}
      {selected && !creationSurface ? <div className="border-b p-2 md:hidden"><button title="返回 BOT 列表" aria-label="返回 BOT 列表" className="grid size-8 place-items-center" onClick={() => actions.showWorkspace(null)}><Codicon name="arrow-left" /></button></div> : null}
      {opening ? <div role={opening.error ? 'alert' : 'status'} className="flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm text-muted-foreground" data-oxlyc-chat-loading><span className="min-w-0 flex-1 break-words">{opening.error ? `${openingTitle}：${opening.error}` : `${dm ? '正在同步' : '正在打开'} ${openingTitle} 的聊天…`}</span>{opening.error ? <button className="shrink-0 underline" onClick={retry}>重试</button> : null}</div> : null}
      <div className="relative flex min-h-0 flex-1"><div className="min-h-0 min-w-0 flex-1" data-oxlyc-bot-workspace={workspace?.id}>{workspace ? workspace.render() : dm ? <NativeDirectChat key={`${dm.profile}:${dm.stored}`} chat={dm} openProfile={openReplyProfile} /> : <div className="grid h-full place-items-center text-sm text-muted-foreground">Hermes Bots</div>}</div><EmbeddedFilePreview /></div>
    </main>
    <SessionPickerDialog open={historyOpen} onOpenChange={setHistoryOpen} onResume={resumeHistory} activeStoredSessionId={dm?.$state.get().storedSessionId} />
  </div>
}
