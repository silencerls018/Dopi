import type { HermesApiRequest } from '@/global'
import { installClipboardShim } from '@/lib/clipboard'

type ParentRequest = {
  channel: 'oxlyc-hermes-capabilities'
  id: string
  kind: 'api' | 'rpc' | 'open-external' | 'bots'
  payload: unknown
}

type ParentResponse = {
  channel: 'oxlyc-hermes-capabilities'
  id: string
  kind: 'response'
  ok: boolean
  result?: unknown
  error?: string
}

const pending = new Map<string, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>()
let nextRequestId = 0

export function requestParent(kind: ParentRequest['kind'], payload: unknown): Promise<unknown> {
  const id = `cap-${Date.now().toString(36)}-${(++nextRequestId).toString(36)}`
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Hermes parent bridge timed out')) }, 150_000)
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value) }, reject: cause => { clearTimeout(timer); reject(cause) } })
    window.parent.postMessage({ channel: 'oxlyc-hermes-capabilities', id, kind, payload } satisfies ParentRequest, '*')
  })
}

export function installEmbeddedParentBridge(): void {
  // Route project receipts before the native preview pane takes ordinary web links.
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest('a') : null
    const url = target?.getAttribute('href')
    if (!url?.startsWith('https://dopi.invalid/drama-library/')) return
    event.preventDefault()
    event.stopPropagation()
    void requestParent('open-external', { url }).catch(error => console.warn('无法打开项目资产库', error))
  }, true)
  window.addEventListener('message', event => {
    const message = event.data as ParentResponse | undefined
    if (
      event.source !== window.parent ||
      !message ||
      message.channel !== 'oxlyc-hermes-capabilities' ||
      message.kind !== 'response' ||
      typeof message.id !== 'string'
    ) return
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    if (message.ok) entry.resolve(message.result)
    else entry.reject(new Error(message.error || 'Hermes capability request failed'))
  })

  window.hermesDesktop = {
    api: <T>(request: HermesApiRequest) => requestParent('api', request) as Promise<T>,
    openExternal: (url: string) => requestParent('open-external', { url }).then(() => undefined),
    openPreviewInBrowser: (url: string) => requestParent('open-external', { url }).then(() => undefined),
    notify: async () => undefined,
    onPreviewFileChanged: () => () => undefined
  } as unknown as typeof window.hermesDesktop
}

export function installEmbeddedBotFileBridge(): void {
  Object.assign(window.hermesDesktop, {
    writeClipboard: async (text: string) => {
      const copied = await requestParent('bots', { kind: 'clipboard', action: 'write-text', text })
      if (copied !== true) throw new Error('复制失败，请重试')
      return true
    },
    revealPath: (path: string) => requestParent('bots', { kind: 'file', action: 'reveal', path }) as Promise<boolean>,
    normalizePreviewTarget: (path: string, cwd?: string) => requestParent('bots', { kind: 'file', action: 'normalize-preview', path, cwd }),
    readFileText: (path: string) => requestParent('bots', { kind: 'file', action: 'read-text', path }),
    readFileDataUrl: (path: string) => requestParent('bots', { kind: 'file', action: 'read-data-url', path }),
    saveGatewayFile: (payload: { path: string; suggestedName?: string }) => requestParent('bots', { ...payload, kind: 'file', action: 'save' }),
    saveImageFromUrl: async (url: string) => {
      // Blob URLs belong to this renderer; materialize only these before IPC.
      let source = url
      if (url.startsWith('blob:')) {
        const blob = await (await fetch(url)).blob()
        source = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error || new Error('无法读取图片'))
          reader.readAsDataURL(blob)
        })
      }
      const result = await requestParent('bots', { kind: 'file', action: 'save-image', path: source }) as { saved?: boolean }
      return result.saved === true
    },
  })
  // The embedded entry does not run official main.tsx. Reuse its shim so
  // controls calling navigator.clipboard.writeText also reach the native host.
  installClipboardShim()
}

export async function readBotClipboardImage(): Promise<File | null> {
  const data = await requestParent('bots', { kind: 'clipboard', action: 'read-image' })
  if (data === null) return null
  if (typeof data !== 'string' || !data.startsWith('data:image/png;base64,')) throw new Error('读取剪贴板图片失败')
  const bytes = Uint8Array.from(atob(data.slice('data:image/png;base64,'.length)), char => char.charCodeAt(0))
  return new File([bytes], 'clipboard.png', { type: 'image/png' })
}

export async function pickBotFolders(): Promise<string[]> {
  const paths = await requestParent('bots', { kind: 'file', action: 'pick-folders' })
  if (!Array.isArray(paths) || !paths.every(path => typeof path === 'string' && path.length > 0)) throw new Error('选择文件夹失败')
  return paths
}
