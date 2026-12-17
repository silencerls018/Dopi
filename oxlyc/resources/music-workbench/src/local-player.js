/* global byId, setStatus, cancelCandidatePlayback, favoriteTarget, closeFavoritePopover */
;(() => {
  const opener = byId('openLocalPlayer')
  const status = byId('status')
  const errors = {
    unsupported: '请从桌面应用打开本地播放器。',
    unavailable: '本地音频文件不可用，请检查文件位置。',
    busy: '播放器正在启动，请稍后重试。',
  }
  let localPlayback = false
  let lastError

  async function send(action, reference) {
    const command = window.musicApp?.localPlayerCommand
    if (!command) return { ok: false, code: 'unsupported' }
    try { return await command(action, reference) }
    catch { return { ok: false, code: 'failed' } }
  }

  async function open(reference) {
    if (opener.hasAttribute('aria-busy')) return
    if (lastError && status.textContent === lastError.message && status.classList.contains('error')) {
      setStatus(lastError.previous, lastError.tone)
    }
    lastError = null
    opener.setAttribute('aria-busy', 'true')
    const result = await send(reference ? 'track' : 'open', reference)
    opener.removeAttribute('aria-busy')
    if (!result?.ok) {
      const message = errors[result?.code] || '无法打开本地播放器，请重试。'
      lastError = { message, previous: status.textContent, tone: status.classList[1] }
      setStatus(message, 'error')
      return
    }
    // Just showing the window must not pause a workbench preview.
    if (!reference) return
    localPlayback = true
    cancelCandidatePlayback()
    for (const audio of document.querySelectorAll('audio')) if (!audio.paused) audio.pause()
  }

  opener.addEventListener('click', () => { void open() })
  byId('playFavoriteLocally').addEventListener('click', () => {
    const reference = favoriteTarget?.reference
    if (!reference) return
    closeFavoritePopover()
    void open(reference)
  })
  document.addEventListener('play', event => {
    if (!localPlayback || event.target.tagName !== 'AUDIO' || event.target.paused) return
    localPlayback = false
    void send('pause')
  }, true)
})()
