const SITES = {
  pixabay: { name: 'Pixabay', origin: 'https://pixabay.com', partition: 'persist:music-pixabay' },
  chosic: { name: 'Chosic', origin: 'https://www.chosic.com', partition: 'persist:music-chosic' },
  audionautix: { name: 'Audionautix', origin: 'https://audionautix.com', partition: 'persist:music-audionautix' },
  incompetech: { name: 'Incompetech', origin: 'https://incompetech.com', partition: 'persist:music-public' },
  mixkit: { name: 'Mixkit', origin: 'https://mixkit.co', partition: 'persist:music-public' },
  freesound: { name: 'Freesound', origin: 'https://freesound.org', partition: 'persist:music-public' },
}
const PAGE_STATE = `(() => ({ url: location.href, ready: document.readyState === 'complete',
  challenge: /just a moment|attention required|security verification|verify you are human|安全验证|人机验证/i.test(document.title)
    || !!document.querySelector('#challenge-running, #challenge-stage, iframe[src^="https://challenges.cloudflare.com/"]')
}))()`
const htmlResponse = response => /text\/html|application\/xhtml/i.test(response.headers?.get('content-type') || '')
const blockedResponse = response => [401, 403, 429, 503].includes(response.status) || htmlResponse(response) || response.headers?.get('cf-mitigated') === 'challenge'

// A normal source-page navigation shares the audio request's Chromium session.
// Only the user completes the site's challenge; no clearance tokens are invented.
function createMusicAccess({ BrowserWindow, session, fetchAudio, getOwner = () => undefined, onStatus = () => {} }) {
  const pending = new Map()
  const report = (track, phase, message) => onStatus({ audioUrl: track.audioUrl, provider: track.provider, phase, message })
  function sourcePage(track) {
    const site = SITES[track.provider]
    try {
      const url = new URL(track.sourceUrl)
      return site && url.origin === site.origin && !url.username && !url.password ? { ...site, url: url.href } : null
    } catch { return null }
  }
  async function openVerification(site, job) {
    const deadline = AbortSignal.any([job.controller.signal, AbortSignal.timeout(120000)])
    const owner = getOwner(), sourceSession = session.fromPartition(site.partition)
    sourceSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    sourceSession.setPermissionCheckHandler(() => false)
    let window
    try {
      window = new BrowserWindow({ show: false, width: 1000, height: 760, autoHideMenuBar: true,
        ...(owner && !owner.isDestroyed() ? { parent: owner } : {}), title: `${site.name} · 验证后自动继续播放或下载`,
        webPreferences: { session: sourceSession, sandbox: true, contextIsolation: true, nodeIntegration: false } })
      const contents = window.webContents
      const allowed = url => { try { return new URL(url).origin === site.origin } catch { return false } }
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      contents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault() })
      contents.on('will-redirect', (event, url, _inPlace, main) => { if (main && !allowed(url)) event.preventDefault() })
      window.on('page-title-updated', event => event.preventDefault())
      window.on('closed', () => job.controller.abort(new Error('已关闭网站验证；再次点击播放或重新下载可以继续验证。')))
      await new Promise((resolve, reject) => {
        let timer, settled = false, checking = false, shown = false
        const finish = error => {
          if (settled) return
          settled = true; clearTimeout(timer)
          deadline.removeEventListener('abort', abort); contents.removeListener('dom-ready', inspect)
          if (error) reject(error); else resolve()
        }
        const abort = () => finish(deadline.reason)
        const inspect = async () => {
          if (checking || settled || window.isDestroyed()) return
          checking = true
          try {
            const state = await contents.executeJavaScript(PAGE_STATE)
            if (settled || !allowed(state.url)) return
            if (state.challenge) {
              if (!shown) {
                shown = true; job.message = `${site.name} 需要安全验证，请在弹出的窗口中完成，通过后自动继续。`
                for (const track of job.waiters.values()) report(track, 'waiting', job.message)
                window.show()
              }
            } else if (state.ready) finish()
          } catch { /* A challenge redirect may replace the page context. */ }
          finally { checking = false; if (!settled) { clearTimeout(timer); timer = setTimeout(inspect, 500) } }
        }
        deadline.addEventListener('abort', abort, { once: true }); contents.on('dom-ready', inspect)
        if (deadline.aborted) { abort(); return }
        window.loadURL(site.url).catch(error => {
          if (error.code !== 'ERR_ABORTED' && error.errno !== -3) finish(new Error(`${site.name} 验证页面无法连接，请检查网络后重试。`))
        })
        timer = setTimeout(inspect, 500)
      })
    } catch (error) {
      if (error?.name === 'TimeoutError') throw new Error('网站验证超时；再次点击播放或重新下载可重新打开验证窗口。', { cause: error })
      throw error
    } finally { if (window && !window.isDestroyed()) window.destroy() }
  }
  function verify(track, site, signal) {
    signal?.throwIfAborted()
    let job = pending.get(site.origin)
    if (!job) {
      job = { controller: new AbortController(), waiters: new Map(), message: '' }
      pending.set(site.origin, job)
      job.promise = openVerification(site, job).finally(() => { if (pending.get(site.origin) === job) pending.delete(site.origin) })
    }
    return new Promise((resolve, reject) => {
      const token = Symbol('audio-request')
      job.waiters.set(token, track)
      if (job.message) report(track, 'waiting', job.message)
      let settled = false
      const finish = error => {
        if (settled) return
        settled = true; signal?.removeEventListener('abort', abort); job.waiters.delete(token)
        if (!job.waiters.size) job.controller.abort(new Error('音频请求已取消。'))
        if (error) reject(error); else resolve()
      }
      const abort = () => finish(signal.reason)
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      job.promise.then(() => finish(), finish)
    })
  }
  return async function fetchWithVerification(track, options = {}) {
    const { interactive = true, ...request } = options
    const requestOnce = () => fetchAudio(track, { ...request, signal: AbortSignal.any([AbortSignal.timeout(30000), ...(request.signal ? [request.signal] : [])]) })
    let response = await requestOnce()
    const site = sourcePage(track)
    if (blockedResponse(response) && interactive && site) {
      void response.body?.cancel().catch(() => {})
      try {
        await verify(track, site, request.signal)
        request.signal?.throwIfAborted()
        response = await requestOnce()
        if (blockedResponse(response)) {
          void response.body?.cancel().catch(() => {})
          throw new Error(`${site.name} 仍拒绝音频访问（${response.status}），请稍后重试或打开来源页。`)
        }
        report(track, 'ready', '网站验证完成，正在继续播放或下载。')
      } catch (error) {
        if (!request.signal?.aborted) report(track, 'error', error.message)
        throw error
      }
    }
    if (htmlResponse(response) || response.headers?.get('cf-mitigated') === 'challenge') {
      void response.body?.cancel().catch(() => {})
      throw new Error('网站返回了验证或错误页面，未取得音频；请点击播放或重新下载重试。')
    }
    return response
  }
}
module.exports = { createMusicAccess }
