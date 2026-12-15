/* global byId, setStatus, cancelCandidatePlayback, favoriteTarget, closeFavoritePopover */
(() => {
  const opener = byId('openLocalPlayer')
  const panel = byId('localPlayerPanel')
  const language = byId('localPlayerLanguage')
  const status = byId('localPlayerStatus')
  const commands = document.querySelectorAll('button[data-player-command]')
  if (window.musicApp?.supportsPlayerShortcut) panel.querySelector('[data-player-command="shortcut"]').classList.remove('hidden')
  const languageKey = 'music-maker:local-player:language'
  const labels = {
    zh: {
      title: '本地播放', language: '控制面板语言', close: '关闭面板',
      open: '打开播放器', file: '打开文件', folder: '浏览文件夹',
      toggle: '播放 / 暂停', stop: '停止', track: '用本地播放器播放',
      shortcut: '创建桌面快捷方式', created: '桌面快捷方式已就绪，可直接打开播放器。', conflict: '桌面已有同名快捷方式，未覆盖。',
      hint: '播放器独立运行，关闭画布后仍可播放。', pending: '正在处理…', sent: '已将指令发送给播放器。',
      unsupported: '请从桌面应用打开本地播放器。',
      closed: '播放器未运行，请先打开播放器。', busy: '播放器正忙，请稍后重试。',
      unavailable: '本地音频文件不可用，请检查文件位置。', failed: '播放器操作失败，请重试。',
    },
    en: {
      title: 'Local playback', language: 'Control panel language', close: 'Close panel',
      open: 'Open player', file: 'Open file', folder: 'Browse folder',
      toggle: 'Play / Pause', stop: 'Stop', track: 'Play in local player',
      shortcut: 'Create desktop shortcut', created: 'Use the desktop shortcut to open the player directly.', conflict: 'A different shortcut with this name already exists.',
      hint: 'Playback continues when you close the canvas.', pending: 'Working…', sent: 'Command sent to the player.',
      unsupported: 'Open the local player from the desktop app.',
      closed: 'Open the player first.', busy: 'The player is busy. Try again shortly.',
      unavailable: 'The local audio file is unavailable. Check its location.', failed: 'Player command failed. Try again.',
    },
  }
  let feedback = 'hint'
  let pending = false
  let localPlayback = false

  function showFeedback(key, error = false) {
    feedback = key
    status.textContent = labels[language.value][key] || labels[language.value].failed
    status.classList.toggle('error', error)
  }

  function renderLanguage() {
    const text = labels[language.value]
    const lang = language.value === 'en' ? 'en' : 'zh-CN'
    panel.lang = opener.lang = byId('playFavoriteLocally').lang = lang
    opener.title = opener.querySelector('span').textContent = byId('localPlayerTitle').textContent = text.title
    opener.setAttribute('aria-label', text.title)
    language.setAttribute('aria-label', text.language)
    byId('closeLocalPlayer').setAttribute('aria-label', text.close)
    for (const button of commands) button.querySelector('span').textContent = text[button.dataset.playerCommand]
    showFeedback(feedback, status.classList.contains('error'))
    positionPanel()
  }

  function positionPanel() {
    if (!panel.matches(':popover-open')) return
    const anchor = opener.getBoundingClientRect()
    const centered = anchor.left + (anchor.width - panel.offsetWidth) / 2
    panel.style.left = `${Math.max(10, Math.min(innerWidth - panel.offsetWidth - 10, centered))}px`
  }

  async function send(action, reference) {
    const command = window.musicApp?.localPlayerCommand
    if (!command) return { ok: false, code: 'unsupported' }
    try {
      return reference ? await command(action, language.value, reference) : await command(action, language.value)
    } catch { return { ok: false, code: 'failed' } }
  }

  async function run(action, reference) {
    if (pending) return
    pending = true
    for (const button of commands) button.disabled = true
    showFeedback('pending')
    const result = await send(action, reference)
    pending = false
    for (const button of commands) button.disabled = false
    if (!result?.ok) {
      if (result?.code === 'closed') localPlayback = false
      showFeedback(result?.code || 'failed', true)
      if (!panel.matches(':popover-open')) setStatus(status.textContent, 'error')
      return
    }
    if (result.canceled) { showFeedback('hint'); return }
    if (action === 'stop') localPlayback = false
    if (['file', 'track', 'toggle'].includes(action)) {
      localPlayback = true
      cancelCandidatePlayback()
      for (const audio of document.querySelectorAll('audio')) if (!audio.paused) audio.pause()
    }
    showFeedback(action === 'shortcut' ? 'created' : 'sent')
  }

  // Only hand playback back after a successful playback request from this workbench.
  document.addEventListener('play', event => {
    if (!localPlayback || event.target.tagName !== 'AUDIO' || event.target.paused) return
    localPlayback = false
    void send('pause')
  }, true)
  for (const button of commands) button.addEventListener('click', () => {
    const action = button.dataset.playerCommand
    if (action !== 'track') { void run(action); return }
    const reference = favoriteTarget?.reference
    if (!reference) return
    closeFavoritePopover()
    void run(action, reference)
  })
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && !pending) showFeedback('hint')
  })
  panel.addEventListener('toggle', positionPanel)
  window.addEventListener('resize', positionPanel)
  document.addEventListener('music-panel-changed', () => {
    if (panel.matches(':popover-open')) panel.hidePopover()
  })
  language.addEventListener('change', () => {
    try { localStorage.setItem(languageKey, language.value) } catch { /* Keep the session preference. */ }
    renderLanguage()
  })
  try { language.value = localStorage.getItem(languageKey) === 'en' ? 'en' : 'zh' } catch { /* Use Chinese by default. */ }
  renderLanguage()
})()
