import { dialog, systemPreferences, type BrowserWindow, type Session, type WebContents } from 'electron'
import { getUiTextLocale } from '../i18n/uiText'

type Permission = 'media' | 'notifications'
type Guest = { owner: BrowserWindow; origin: string; visible: () => boolean }
type Site = { granted: Set<Permission>; pending: Map<Permission, Promise<boolean>> }
type Partition = { guests: Map<WebContents, Guest & { clipboard: ReturnType<typeof clipboardAccess> }>; sites: Map<string, Site> }
const partitions = new WeakMap<Session, Partition>()

function getOrigin(url: string | undefined) {
  return url && URL.canParse(url) ? new URL(url).origin : undefined
}

const permissionLabels = {
  'zh-CN': {
    media: '允许本项目的 Hermes 使用麦克风吗？',
    notifications: '允许本项目的 Hermes 显示系统通知吗？',
    'clipboard-read': '允许本项目的 Hermes 读取一次剪贴板内容吗？',
    allowOnce: '仅允许这一次', allow: '允许', decline: '暂不允许',
  },
  en: {
    media: 'Allow Hermes to use the microphone in this project?',
    notifications: 'Allow Hermes to show system notifications for this project?',
    'clipboard-read': 'Allow Hermes to read the clipboard once in this project?',
    allowOnce: 'Allow once', allow: 'Allow', decline: 'Not now',
  },
}

async function ask(owner: BrowserWindow, permission: Permission | 'clipboard-read'): Promise<boolean> {
  const labels = permissionLabels[getUiTextLocale()]
  const choice = await dialog.showMessageBox(owner, { type: 'question', title: 'Hermes', message: labels[permission],
    buttons: [permission === 'clipboard-read' ? labels.allowOnce : labels.allow, labels.decline], defaultId: 1, cancelId: 1, noLink: true })
  if (choice.response !== 0) return false
  if (permission === 'media' && process.platform === 'darwin') return systemPreferences.askForMediaAccess('microphone')
  return true
}

// Electron does not include userGesture on clipboard permission requests. Bind
// each prompt to a recent native action in this view, never a site-wide grant.
function clipboardAccess(contents: WebContents, guest: Guest) {
  const { owner, origin } = guest
  let expires = 0
  let pending = false
  let generation = 0
  const foreground = () => {
    if (contents.isDestroyed() || owner.isDestroyed() || !guest.visible() || !owner.isFocused() || !contents.isFocused()) return false
    // The authenticated SPA uses hash routes at /. Handoff and preview pages
    // can share its origin but are not the Hermes application.
    const url = URL.parse(contents.getURL())
    return url?.origin === origin && url.pathname === '/'
  }
  const clear = () => { expires = 0 }
  const activate = () => { expires = !pending && foreground() ? performance.now() + 1500 : 0 }
  const mouse = (_event: Electron.Event, input: Electron.MouseInputEvent) => {
    if (input.type === 'mouseUp' && input.button === 'left') activate()
    // The native terminal probes for paste availability on context-menu open.
    if (input.type === 'mouseDown' && input.button === 'right') activate()
  }
  const key = (_event: Electron.Event, input: Electron.Input) => {
    if (input.type !== 'keyDown') return
    clear()
    if (input.isAutoRepeat || input.isComposing || input.alt) return
    if (input.key === 'Enter' || input.key === ' ' || input.key === 'ContextMenu' ||
        (input.shift && (input.key === 'Insert' || input.key === 'F10')) ||
        ((input.control || input.meta) && input.key.toLowerCase() === 'v')) activate()
  }
  const navigate = (details: Electron.WebContentsDidStartNavigationEventParams) => {
    if (details.isMainFrame) { clear(); generation++ }
  }
  contents.on('before-mouse-event', mouse)
  contents.on('before-input-event', key)
  contents.on('blur', clear)
  contents.on('did-start-navigation', navigate)
  return {
    async request() {
      const active = performance.now() < expires
      clear()
      if (!active || pending || !foreground()) return false
      const start = generation
      pending = true
      try {
        return await ask(owner, 'clipboard-read') && start === generation && foreground()
      } finally { pending = false }
    },
    dispose() {
      clear()
      generation++
      contents.removeListener('before-mouse-event', mouse)
      contents.removeListener('before-input-event', key)
      contents.removeListener('blur', clear)
      contents.removeListener('did-start-navigation', navigate)
    },
  }
}

function createPartition(session: Session): Partition {
  const guests: Partition['guests'] = new Map(), sites = new Map<string, Site>()
  session.setPermissionCheckHandler((contents, permission, url, detail) => {
    const origin = getOrigin(url)
    if (!origin) return false
    const site = sites.get(origin)
    if (!contents) return permission === 'notifications' && site?.granted.has('notifications') === true
    const guest = guests.get(contents)
    if (!guest || guest.origin !== origin || !detail.isMainFrame) return false
    if (permission === 'clipboard-sanitized-write') return guest.visible() && contents.isFocused()
    if (permission === 'media' && detail.mediaType !== 'audio') return false
    return (permission === 'notifications' || permission === 'media') && site?.granted.has(permission) === true
  })
  session.setPermissionRequestHandler((contents, permission, callback, detail) => {
    const guest = guests.get(contents)
    if (!guest || getOrigin(detail.requestingUrl) !== guest.origin || !detail.isMainFrame) return callback(false)
    if (permission === 'clipboard-read') {
      void guest.clipboard.request().then(callback, () => callback(false))
      return
    }
    if (permission === 'clipboard-sanitized-write') return callback(guest.visible() && contents.isFocused())
    if (permission !== 'media' && permission !== 'notifications') return callback(false)
    if (permission === 'media' && (!('mediaTypes' in detail) || detail.mediaTypes?.length !== 1 || detail.mediaTypes[0] !== 'audio')) return callback(false)
    const site = sites.get(guest.origin)!
    if (site.granted.has(permission)) return callback(true)
    if (!guest.visible() || !contents.isFocused()) return callback(false)
    let decision = site.pending.get(permission)
    if (!decision) {
      decision = ask(guest.owner, permission).then(allow => {
        if (!allow || !guests.has(contents) || !guest.visible()) return false
        site.granted.add(permission)
        return true
      }).catch(() => false).finally(() => site.pending.delete(permission))
      site.pending.set(permission, decision)
    }
    void decision.then(allowed => callback(allowed && guests.has(contents)))
  })
  return { guests, sites }
}

/** The per-project session keeps microphone and notification grants across BOT
 * tab switches. Only its authenticated, focused main frame can ask for access. */
export function attachWebappPermissions(session: Session, contents: WebContents, guest: Guest) {
  let partition = partitions.get(session)
  if (!partition) {
    partition = createPartition(session)
    partitions.set(session, partition)
  }
  if (!partition.sites.has(guest.origin)) partition.sites.set(guest.origin, { granted: new Set(), pending: new Map() })
  const clipboard = clipboardAccess(contents, guest)
  partition.guests.set(contents, { ...guest, clipboard })
  return () => { clipboard.dispose(); partition.guests.delete(contents) }
}
