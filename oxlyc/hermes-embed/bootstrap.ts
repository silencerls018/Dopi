async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  // These panes mount the classic components without the Portal shell's stage,
  // composer and toast anchors. Use Hermes' per-load override before loading these panes.
  if (['bots', 'kanban'].includes(params.get('embed') || '')) {
    if (params.get('shell') !== 'classic') {
      const url = new URL(window.location.href)
      url.searchParams.set('shell', 'classic')
      window.history.replaceState(window.history.state, '', url.href)
    }
    // The embedded window has no native title bar. Classic toast positioning reads this inset.
    document.documentElement.style.setProperty('--titlebar-band-height', '0px')
  }
  if (params.get('embed') === 'bots') {
    const { installEmbeddedParentBridge } = await import('./embed/parent-bridge')
    installEmbeddedParentBridge()
    const { mountBotsEmbed, refreshBotsEmbed } = await import('./embed/bots-root')
    let mounted = false
    let mounting: Promise<void> | null = null
    let refreshing: Promise<void> | null = null
    const mount = () => {
      if (!mounting) mounting = mountBotsEmbed().then(() => { mounted = true }).finally(() => { mounting = null })
      return mounting
    }
    window.addEventListener('message', event => {
      const message = event.data
      if (event.source !== window.parent || message?.channel !== 'oxlyc-hermes-capabilities'
        || message.kind !== 'refresh-bot-page' || typeof message.id !== 'string') return
      if (!refreshing) refreshing = (mounted ? refreshBotsEmbed() : mount()).finally(() => { refreshing = null })
      void refreshing.then(
        () => window.parent.postMessage({ channel: message.channel, kind: 'bot-page-refreshed', id: message.id, ok: true }, '*'),
        error => window.parent.postMessage({ channel: message.channel, kind: 'bot-page-refreshed', id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) }, '*'),
      )
    })
    await mount().catch(error => console.error('Hermes BOT 页面启动失败', error))
    return
  }
  if (params.get('embed') === 'kanban') {
    const { installEmbeddedParentBridge } = await import('./embed/parent-bridge')
    installEmbeddedParentBridge()
    const { mountKanbanEmbed } = await import('./embed/kanban-root')
    mountKanbanEmbed(params.get('board') || 'default')
    return
  }
  await import('./main')
}

void boot()
