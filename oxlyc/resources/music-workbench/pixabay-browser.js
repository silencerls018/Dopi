const { buildPixabaySearchUrl, parsePixabayTracks } = require('./music-search')

const ORIGIN = 'https://pixabay.com'
const PARTITION = 'persist:music-pixabay'
const PAGE_STATE = `(() => ({
  url: location.href,
  ready: document.readyState === 'complete',
  bootstrap: typeof window.__BOOTSTRAP_URL__ === 'string' ? window.__BOOTSTRAP_URL__ : '',
  challenge: /just a moment|attention required|security verification|verify you are human|请稍候|请稍等|安全验证|人机验证/i.test(document.title)
    || /正在进行安全验证|正在验证您是否是真人/.test(document.body?.innerText?.slice(0, 2000) || '')
    || !!document.querySelector('#challenge-running, #challenge-stage, iframe[src^="https://challenges.cloudflare.com/"]')
}))()`
const DATA_PAGE_STATE = `(() => {
  const state = ${PAGE_STATE};
  state.ready = document.readyState === 'complete';
  if (!state.challenge) {
    try { state.data = JSON.parse(document.querySelector('pre')?.textContent || document.body?.innerText || ''); } catch {}
  }
  return state;
})()`

function sameOrigin(url, origin) {
  try { return new URL(url).origin === origin } catch { return false }
}

function samePage(url, expected) {
  try {
    const current = new URL(url), target = new URL(expected)
    // Cloudflare may keep its temporary navigation parameters after verification.
    // Ignore only those parameters when matching the user's original search.
    for (const key of ['__cf_chl_rt_tk', '__cf_chl_tk']) current.searchParams.delete(key)
    return current.origin === target.origin && current.pathname === target.pathname && current.search === target.search
  } catch { return false }
}

// Use an ordinary Chromium navigation: the site may require JavaScript or a
// user-completed verification. Never fabricate clearance cookies or solve challenges.
function createMusicBrowser({ BrowserWindow, session }, adapter = {}) {
  const origin = adapter.origin || ORIGIN, label = adapter.label || 'Pixabay'
  let browserSession, busy = false
  function getSession() {
    if (!browserSession) {
      browserSession = session.fromPartition(adapter.partition || PARTITION)
      browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
      browserSession.setPermissionCheckHandler(() => false)
      browserSession.on('will-download', event => event.preventDefault())
    }
    return browserSession
  }

  async function search({ query, signal, onProgress = () => {}, owner }) {
    if (busy) throw new Error(`${label} 正在搜索或等待验证，请先完成或取消当前搜索。`)
    signal?.throwIfAborted()
    busy = true
    let window
    const canceled = new AbortController()
    const deadline = AbortSignal.any([canceled.signal, AbortSignal.timeout(120000), ...(signal ? [signal] : [])])
    try {
      const sourceSession = getSession()
      const searchUrl = adapter.buildUrl ? adapter.buildUrl(query) : buildPixabaySearchUrl(query)
      window = new BrowserWindow({
        show: false, width: 1000, height: 760, autoHideMenuBar: true,
        ...(owner && !owner.isDestroyed() ? { parent: owner } : {}),
        title: `${label} · 验证后自动继续搜索`,
        webPreferences: { session: sourceSession, sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      window.on('closed', () => canceled.abort(new Error(`已关闭 ${label} 验证窗口，搜索已取消。`)))
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', (event, url) => { if (!sameOrigin(url, origin)) event.preventDefault() })
      window.webContents.on('will-redirect', (event, url, _inPlace, isMainFrame) => { if (isMainFrame && !sameOrigin(url, origin)) event.preventDefault() })
      window.on('page-title-updated', event => event.preventDefault())
      onProgress(`正在通过 ${label} 网页搜索音乐；如需验证，会打开验证窗口…`)
      // BrowserWindow.webContents itself throws after the native window closes.
      // Capture the emitter while alive so cancellation can always settle.
      const contents = window.webContents
      let shown = false
      const showVerification = message => {
        onProgress(message)
        if (!shown) { shown = true; window.show(); window.focus() }
      }
      const waitForPage = (targetUrl, dataPage = false) => new Promise((resolve, reject) => {
        let timer, checking = false, settled = false, prepared = false, httpStatus = 0
        const finish = (error, value) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          deadline.removeEventListener('abort', abort)
          contents.removeListener('dom-ready', inspect)
          contents.removeListener('did-navigate', navigated)
          if (error) reject(error); else resolve(value)
        }
        const abort = () => finish(deadline.reason)
        const navigated = (_event, _url, status) => { httpStatus = status }
        const inspect = async () => {
          if (settled || checking || window.isDestroyed()) return
          checking = true
          try {
            const state = await contents.executeJavaScript(dataPage ? DATA_PAGE_STATE : adapter.pageState ? adapter.pageState(query) : PAGE_STATE)
            if (settled) return
            if (!sameOrigin(state.url, origin)) return
            if (state.challenge && (!adapter.readTracks || !state.ready)) {
              if (!shown) showVerification(`${label} 需要网站验证，请在打开的窗口中完成；通过后会自动继续搜索。关闭验证窗口可取消。`)
              return
            }
            if (samePage(state.url, targetUrl)) {
              if (dataPage) {
                if (httpStatus >= 400 && state.ready) {
                  finish(new Error(`Pixabay 网站仍拒绝访问音乐数据（${httpStatus}）。请在来源网站确认访问状态，或选择其他音乐来源。`))
                } else if (state.data !== undefined) finish(null, state.data)
                else if (state.ready) finish(new Error('Pixabay 未返回音乐数据；网站可能限制了访问或调整了页面格式。'))
                return
              }
              if (adapter.prepare && state.canPrepare && !prepared) {
                prepared = true
                try { await window.webContents.executeJavaScript(adapter.prepare(query)) }
                catch { finish(new Error(`${label} 搜索表单无法提交，请打开来源网站查看。`)) }
                return
              }
              if (adapter.readTracks && state.ready) { finish(null, state); return }
              if (state.bootstrap) {
                const url = new URL(state.bootstrap, origin)
                if (url.origin !== origin || !/^\/bootstrap\/[a-z0-9]+\.json$/i.test(url.pathname) || url.search) {
                  finish(new Error(`${label} 页面数据地址异常，已停止读取。`))
                } else finish(null, url.href)
                return
              }
              if (!adapter.readTracks && state.ready && httpStatus >= 400) finish(new Error(`Pixabay 网站拒绝访问搜索页面（${httpStatus}）。请在来源网站确认访问状态，或选择其他音乐来源。`))
            }
          } catch { /* A normal page navigation can replace its JavaScript context. */ }
          finally {
            checking = false
            if (!settled) { clearTimeout(timer); timer = setTimeout(inspect, 500) }
          }
        }
        deadline.addEventListener('abort', abort, { once: true })
        contents.on('dom-ready', inspect)
        contents.on('did-navigate', navigated)
        if (deadline.aborted) { abort(); return }
        // ERR_ABORTED can be a normal challenge redirect; the bounded page check
        // continues, but transport failures stop immediately instead of retrying.
        const navigation = dataPage ? window.loadURL(targetUrl, { httpReferrer: searchUrl })
          : adapter.loadOptions ? window.loadURL(targetUrl, adapter.loadOptions(query)) : window.loadURL(targetUrl)
        navigation.catch(error => {
          if (error.code !== 'ERR_ABORTED' && error.errno !== -3) finish(new Error(`${label} 页面无法连接，请检查网络后重试。`))
        })
        timer = setTimeout(inspect, 500)
      })
      const bootstrapUrl = await waitForPage(searchUrl)
      onProgress(`${label} 页面已就绪，正在读取音乐候选…`)
      if (adapter.readTracks) return adapter.readTracks(bootstrapUrl, searchUrl)
      const response = await sourceSession.fetch(bootstrapUrl, { signal: deadline, credentials: 'include', referrer: searchUrl, headers: { Accept: 'application/json' } })
      let data
      if ([401, 403].includes(response.status) || response.headers?.get('cf-mitigated') === 'challenge' || /text\/html|application\/xhtml/i.test(response.headers?.get('content-type') || '')) {
        // Use the same ordinary browser session for the data URL's own challenge.
        // A successful navigation supplies the JSON directly: no retry loop and
        // no imported/fabricated clearance cookies or automated challenge solving.
        await response.body?.cancel()
        deadline.throwIfAborted()
        onProgress(`Pixabay 音乐数据请求被网站拦截（${response.status}），正在通过网站页面继续读取；如需验证会打开窗口。`)
        data = await waitForPage(bootstrapUrl, true)
        onProgress('Pixabay 已取得音乐数据，正在继续搜索…')
      } else {
        if (!response.ok) throw new Error(response.status === 429 ? 'Pixabay 请求过于频繁（429），请稍后再搜索。' : `Pixabay 音乐数据读取失败（${response.status}），请稍后重新搜索。`)
        try { data = await response.json() }
        catch {
          deadline.throwIfAborted()
          throw new Error('Pixabay 未返回音乐数据；网站可能调整了页面格式。')
        }
      }
      deadline.throwIfAborted()
      if (!Array.isArray(data?.page?.results)) throw new Error('Pixabay 页面数据格式已变化，暂时无法读取音乐候选。')
      return parsePixabayTracks(data, searchUrl)
    } catch (error) {
      if (error?.name === 'TimeoutError') throw new Error(`${label} 搜索或网站验证超时，请检查网络并重新搜索。`, { cause: error })
      throw error
    } finally {
      if (window && !window.isDestroyed()) window.destroy()
      busy = false
    }
  }

  function fetchAudio(url, options = {}) {
    const target = new URL(url)
    if (target.protocol !== 'https:' || !(adapter.audioHosts || ['cdn.pixabay.com']).includes(target.hostname) || target.username || target.password) {
      throw new Error(`${label} 音频地址异常，已停止下载。`)
    }
    return getSession().fetch(target.href, { ...options, redirect: 'error' })
  }
  return { search, fetchAudio }
}

module.exports = { createPixabayBrowser: electron => createMusicBrowser(electron), createMusicBrowser }
