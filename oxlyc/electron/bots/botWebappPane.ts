import { app, BrowserWindow, ipcMain, session, shell, WebContentsView, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle, type WebContents } from 'electron'
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { projectIdFromUrl, watchCanvasProjectWindow } from '../ai/canvasProjectWindow'
import { DRAMA_OPEN_EVENT, readDramaLibraryLink } from '../shared/dramaAnalysisTool'
import { attachWebappPermissions } from './botWebappPermissions'
import { readDesktopBotStatus } from './desktopBotBackground'
import { seedBotModelCatalog } from './botModelCatalogCache'
import { projectTaskResetAt } from '../projects/projectTaskReset'

type SenderEvent = IpcMainEvent | IpcMainInvokeEvent
type Pane = {
  projectId: string; origin?: string
  id: string; ownerId: number; owner: BrowserWindow; abort: AbortController; ready: boolean
  bounds: Rectangle | null; view?: WebContentsView; stalled?: boolean; detach: () => void
}

export function nativePaneBounds(input: unknown, zoom: number, size: number[]): Rectangle | null {
  if (!input || typeof input !== 'object' || !Number.isFinite(zoom) || zoom <= 0) return null
  const { x, y, width, height } = input as Rectangle
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null
  const left = Math.max(0, Math.round(x * zoom)), top = Math.max(0, Math.round(y * zoom))
  const right = Math.min(size[0], Math.round((x + width) * zoom)), bottom = Math.min(size[1], Math.round((y + height) * zoom))
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null
}

function ownerOf(event: SenderEvent): BrowserWindow | undefined {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || event.sender.isDestroyed()) return
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (owner && !owner.isDestroyed() && owner.webContents === event.sender) return owner
}

function projectWebappPartition(projectId: string) {
  return 'dopi-bot-webapp-' + createHash('sha256').update(projectId).digest('hex')
}

function layout(pane: Pane) {
  if (!pane.view || pane.owner.isDestroyed()) return
  const rect = nativePaneBounds(pane.bounds, pane.owner.webContents.getZoomFactor(), pane.owner.getContentSize())
  if (rect) pane.view.setBounds(rect)
  else if (pane.view.webContents.isFocused()) pane.owner.webContents.focus()
  pane.view.setVisible(pane.ready && !pane.stalled && !!rect)
}

function guestPreferences(isolated: Electron.Session): Electron.WebPreferences {
  return { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, webSecurity: true }
}

// Hermes opens a handoff page. Its BroadcastChannel handshake
// gets a one-use ticket from the opener, never from DOPI or the URL.
function isWebappWindow(raw: string, origin: string) {
  if (!URL.canParse(raw)) return false
  const url = new URL(raw)
  if (url.protocol !== 'http:' || url.origin !== origin || url.pathname !== '/webapp/window' || url.search || url.username || url.password) return false
  const params = new URLSearchParams(url.hash.slice(1))
  return params.size === 3 && params.has('route') && params.has('query') &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(params.get('channel') || '')
}

// The Webapp builds a sandboxed HTML preview inside a same-origin blob.
// It needs neither the app preload nor another privileged window.
function isWebappPreview(raw: string, origin: string) {
  return raw.startsWith('blob:' + origin + '/') && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(raw.slice(origin.length + 6))
}

function handleWebappLinks(contents: WebContents, origin: string, owner: BrowserWindow, projectId: string, signal: AbortSignal) {
  // Electron omits Chromium's userGesture flag from its popup/navigation API.
  // Accept one system-browser handoff per native click or keyboard activation.
  let activated = 0
  contents.on('before-mouse-event', (_event, input) => {
    if (input.type === 'mouseUp' && (input.button === 'left' || input.button === 'middle')) activated = Date.now()
  })
  contents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && !input.isAutoRepeat && (input.key === 'Enter' || input.key === ' ')) activated = Date.now()
  })
  const openClickedLink = (raw: string) => {
    if (!activated || Date.now() - activated > 5000 || !URL.canParse(raw)) return
    const target = new URL(raw)
    if (target.hostname.replace(/\.$/, '') === 'dopi.invalid') {
      activated = 0
      const request = readDramaLibraryLink(target.href, projectId)
      if (request && !owner.isDestroyed() && projectIdFromUrl(owner.webContents.getURL()) === projectId) {
        owner.webContents.send(DRAMA_OPEN_EVENT, request)
      }
      return
    }
    if (!['http:', 'https:'].includes(target.protocol) || target.origin === origin || target.username || target.password ||
        /^(?:127\.|0\.0\.0\.0$|\[::(?:1|ffff:7f[\da-f]{2}:[\da-f]+)\]$)|(?:^|\.)localhost\.?$/i.test(target.hostname) ||
        target.pathname === '/webapp/launch') return
    activated = 0
    void shell.openExternal(target.href).catch(() => {})
  }
  contents.setWindowOpenHandler(({ url, postBody }) => {
    if (signal.aborted || owner.isDestroyed() || projectIdFromUrl(owner.webContents.getURL()) !== projectId) return { action: 'deny' }
    const preview = isWebappPreview(url, origin)
    const opener = URL.parse(contents.getURL())
    if (!postBody && activated && Date.now() - activated <= 5000 && opener?.origin === origin && opener.pathname === '/' &&
        (isWebappWindow(url, origin) || preview)) {
      activated = 0
      const preferences = guestPreferences(contents.session)
      return { action: 'allow', overrideBrowserWindowOptions: {
        webPreferences: preferences, autoHideMenuBar: true,
        width: 1080, height: 760, backgroundColor: '#10111a',
      } }
    }
    if (!postBody) openClickedLink(url)
    return { action: 'deny' }
  })
  contents.on('did-create-window', (child, details) => {
    const preview = isWebappPreview(details.url, origin)
    if (signal.aborted || (!preview && !isWebappWindow(details.url, origin)) || child.webContents.session !== contents.session) {
      child.destroy()
      return
    }
    const close = () => { if (!child.isDestroyed()) child.destroy() }
    signal.addEventListener('abort', close, { once: true })
    child.once('closed', () => signal.removeEventListener('abort', close))
    if (preview) {
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      // Chromium also emits will-navigate for the initial blob document.
      child.webContents.on('will-navigate', event => { if (event.url !== details.url) event.preventDefault() })
      child.webContents.on('will-redirect', event => { if (event.isMainFrame) event.preventDefault() })
      return
    }
    const detach = attachWebappPermissions(contents.session, child.webContents, {
      owner: child, origin, visible: () => !child.isDestroyed() && child.isVisible() && !child.isMinimized(),
    })
    child.once('closed', detach)
    handleWebappLinks(child.webContents, origin, owner, projectId, signal)
  })
  contents.on('will-navigate', event => {
    if (URL.canParse(event.url) && new URL(event.url).origin === origin) return
    event.preventDefault()
    openClickedLink(event.url)
  })
  contents.on('will-redirect', event => {
    if (event.isMainFrame && (!URL.canParse(event.url) || new URL(event.url).origin !== origin)) event.preventDefault()
  })
}

class WebappStarting extends Error {}

// These Hermes app/routes.ts entries never resolve to a session, even if an
// imported database happens to contain a matching stored ID.
const reservedRoutes = new Set(['settings', 'command-center', 'session-import', 'connections', 'capabilities', 'messaging',
  'webhooks', 'artifacts', 'cron', 'inbox', 'profiles', 'agents', 'starmap', 'design-system'])

function loadWebapp(view: WebContentsView, url: URL, signal: AbortSignal): Promise<void> {
  const contents = view.webContents
  // Upstream saves the exchanged token, then location.replace() commits to the
  // project SPA. A long-running subresource must not prevent its first layout.
  const query = new URLSearchParams(url.hash.slice(1)).get('query') || ''
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', stopped)
      contents.removeListener('did-navigate', navigated)
      contents.removeListener('did-fail-load', failed)
      if (error) reject(error); else resolve()
    }
    const navigated = (_event: Electron.Event, href: string, status: number) => {
      const loaded = URL.canParse(href) && new URL(href)
      if (!loaded || loaded.origin !== url.origin) return
      // A starting gateway can answer the handoff document with a plain 503.
      // There is no login script on that response to navigate the view forward.
      if (loaded.pathname === url.pathname && status >= 400) {
        done(status === 503 ? new WebappStarting('项目 Hermes 服务正在启动，请重试。') : new Error('Hermes 未能载入项目登录页面。'))
        return
      }
      if (loaded.pathname !== '/') return
      if (loaded.search !== query || status < 200 || status >= 400) done(new Error('无法载入本项目的 Hermes 官方页面。'))
      else done()
    }
    const failed = (_event: Electron.Event, code: number, _description: string, _href: string, mainFrame: boolean) => {
      if (mainFrame && code !== -3) done(new Error('无法载入本项目的 Hermes 官方页面。'))
    }
    const stopped = () => done(new Error('BOT 页面已关闭。'))
    const timer = setTimeout(() => done(new Error('Hermes 官方页面登录超时，请重新连接。')), 60_000)
    contents.on('did-navigate', navigated)
    contents.on('did-fail-load', failed)
    signal.addEventListener('abort', stopped, { once: true })
    if (signal.aborted) { stopped(); return }
    void contents.loadURL(url.href).catch((e: { code?: string }) => {
      // The one-use page may already have redirected when loadURL settles.
      if (e.code !== 'ERR_ABORTED') done(new Error('无法载入本项目的 Hermes 官方页面。'))
    })
  })
}

/** Only the main DOPI window can own a view. Guests never get a DOPI preload,
 * a renderer-selected URL, or the host's cookies, IPC bridge or protocol handlers. */
export function registerBotWebappPane(ticket: (projectId: string, signal: AbortSignal, connecting: () => void) => Promise<URL>) {
  ipcMain.handle('oxlyc:bots:webapp:visited', async (event, projectId) => {
    const owner = ownerOf(event)
    if (!owner || typeof projectId !== 'string' || !projectId || projectIdFromUrl(owner.webContents.getURL()) !== projectId) return false
    // Checking for the existing partition also recognizes visits from earlier releases.
    // Creating an Electron Session here would create a partition for every new project.
    const dir = path.join(app.getPath('sessionData'), 'Partitions', projectWebappPartition(projectId))
    return stat(dir).then(entry => entry.isDirectory(), () => false)
  })
  const panes = new Map<number, Pane>()
  function close(pane: Pane) {
    if (panes.get(pane.ownerId) !== pane) return
    panes.delete(pane.ownerId)
    pane.detach()
    pane.abort.abort()
    if (pane.view) {
      if (!pane.owner.isDestroyed()) pane.owner.contentView.removeChildView(pane.view)
      if (!pane.view.webContents.isDestroyed()) pane.view.webContents.close({ waitForBeforeUnload: false })
    }
  }
  const fail = (pane: Pane) => {
    if (panes.get(pane.ownerId) !== pane) return
    if (!pane.owner.isDestroyed()) pane.owner.webContents.send('oxlyc:bots:webapp:failed', { viewId: pane.id, message: 'Hermes 官方页面已退出，请重新连接。' })
    close(pane)
  }
  ipcMain.handle('oxlyc:bots:webapp:open', async (event, projectId, id, bounds) => {
    const owner = ownerOf(event)
    if (!owner || typeof projectId !== 'string' || !projectId || projectIdFromUrl(owner.webContents.getURL()) !== projectId ||
        typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('请从当前项目的 BOT 模式打开 Hermes。')
    const previous = panes.get(owner.id)
    if (previous) close(previous)
    const pane: Pane = { id, projectId, ownerId: owner.id, owner, ready: false, bounds, abort: new AbortController(), detach: () => {} }
    panes.set(owner.id, pane)
    const detach = watchCanvasProjectWindow(owner.webContents, projectId, () => close(pane))
    const resized = () => layout(pane)
    const closed = () => close(pane)
    owner.on('resize', resized)
    owner.once('closed', closed)
    pane.detach = () => { detach(); owner.removeListener('resize', resized); owner.removeListener('closed', closed) }
    const progress = (stage: 'gateway' | 'page' | 'stalled' | 'responsive') => {
      if (!pane.abort.signal.aborted && !owner.isDestroyed()) owner.webContents.send('oxlyc:bots:webapp:progress', { viewId: id, stage })
    }
    const signIn = () => ticket(projectId, pane.abort.signal, () => progress('gateway'))
    try {
      const url = await signIn()
      pane.abort.signal.throwIfAborted()
      progress('page')
      const partition = 'persist:' + projectWebappPartition(projectId)
      const isolated = session.fromPartition(partition)
      const view = new WebContentsView({ webPreferences: guestPreferences(isolated) })
      pane.view = view
      const contents = view.webContents
      const detachPermissions = attachWebappPermissions(isolated, contents, { owner, origin: url.origin,
        visible: () => pane.ready && !pane.abort.signal.aborted && view.getVisible() })
      pane.abort.signal.addEventListener('abort', detachPermissions, { once: true })
      handleWebappLinks(contents, url.origin, owner, projectId, pane.abort.signal)
      // Give slow frames time to recover. Keep the guest (including unsent
      // drafts) alive until the user explicitly chooses to reconnect.
      let stalledTimer: ReturnType<typeof setTimeout> | undefined
      const clearStall = () => { clearTimeout(stalledTimer); stalledTimer = undefined }
      contents.on('unresponsive', () => {
        if (pane.stalled || stalledTimer || pane.abort.signal.aborted) return
        stalledTimer = setTimeout(() => {
          pane.stalled = true
          layout(pane)
          progress('stalled')
        }, 5000)
      })
      contents.on('responsive', () => {
        clearStall()
        if (!pane.stalled || pane.abort.signal.aborted) return
        pane.stalled = false
        layout(pane)
        progress('responsive')
      })
      pane.abort.signal.addEventListener('abort', clearStall, { once: true })
      contents.on('render-process-gone', () => fail(pane))
      contents.on('destroyed', () => fail(pane))
      view.setVisible(false)
      owner.contentView.addChildView(view)
      if (!pane.bounds) {
        // A returning project loads on the canvas before its BOT slot has a DOM
        // rectangle. Give the hidden official app a desktop viewport at first paint.
        const [width, height] = owner.getContentSize()
        view.setBounds({ x: 0, y: 0, width, height })
      }
      layout(pane)
      try {
        await loadWebapp(view, url, pane.abort.signal)
      } catch (error) {
        if (!(error instanceof WebappStarting)) throw error
        pane.abort.signal.throwIfAborted()
        const next = await signIn()
        pane.abort.signal.throwIfAborted()
        if (next.origin !== url.origin) throw new Error('本项目的 Hermes 服务地址已改变，请重新连接。', { cause: error })
        progress('page')
        await loadWebapp(view, next, pane.abort.signal)
      }
      pane.abort.signal.throwIfAborted()
      pane.origin = url.origin
      pane.ready = true
      layout(pane)
    } catch (cause) {
      const cancelled = pane.abort.signal.aborted
      close(pane)
      if (!cancelled) throw cause
    }
  })
  ipcMain.handle('oxlyc:bots:webapp:focus-session', async (event, id, profile, sessionId) => {
    const owner = ownerOf(event), pane = owner && panes.get(owner.id)
    if (!pane?.ready || pane.id !== id || !pane.view || !pane.origin ||
        typeof profile !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile) ||
        typeof sessionId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(sessionId) || reservedRoutes.has(sessionId)) return false
    const { projectId, origin, view } = pane
    const current = () => panes.get(pane.ownerId) === pane && !pane.stalled && view.getVisible() &&
      !pane.owner.isDestroyed() && projectIdFromUrl(pane.owner.webContents.getURL()) === projectId && !view.webContents.isDestroyed()
    if (!current()) return false
    const reset = projectTaskResetAt(projectId)
    const { sessions } = await readDesktopBotStatus(projectId, reset)
    const known = sessions.find(row => row.projectId === projectId && row.updatedAt > reset && row.work && (
      (row.profile === profile && row.work.sessionId === sessionId) ||
      (row.work.sender === profile && row.work.senderSessionId === sessionId)))
    if (!known || !current() || projectTaskResetAt(projectId) !== reset) return false
    if (known.home) await seedBotModelCatalog(known.home, profile)
    if (!current() || projectTaskResetAt(projectId) !== reset) return false
    // Match Hermes' sessionRoute() for a local profile. HashRouter switches the
    // conversation in place, preserving the authenticated guest and its drafts.
    const hash = '#/' + encodeURIComponent(sessionId) + '?' + new URLSearchParams({ profile })
    const code = `location.origin === ${JSON.stringify(origin)} && location.pathname === '/' &&
      (location.hash = ${JSON.stringify(hash)}) === location.hash`
    return await view.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code }]) === true
  })
  ipcMain.on('oxlyc:bots:webapp:bounds', (event, id, bounds) => {
    const owner = ownerOf(event), pane = owner && panes.get(owner.id)
    if (!pane || pane.id !== id) return
    pane.bounds = bounds
    layout(pane)
  })
  ipcMain.on('oxlyc:bots:webapp:close', (event, id) => {
    const owner = ownerOf(event), pane = owner && panes.get(owner.id)
    if (pane && pane.id === id) close(pane)
  })
  return () => { for (const pane of panes.values()) close(pane) }
}
