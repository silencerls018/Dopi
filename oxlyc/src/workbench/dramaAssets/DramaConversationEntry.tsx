import React from 'react'
import { createPortal } from 'react-dom'
import { DRAMA_OPEN_EVENT } from '../../../electron/shared/dramaAnalysisTool'
import { getDesktopBridge } from '../../desktop/bridge'
import { DramaDocument, prepareDramaPopup } from './dramaPopup'
import { ChunkErrorBoundary, importWithRetry, isChunkLoadNetworkError } from '../../ui/chunkBoundary'
import './dramaWindowStatus.css'

const Workspace = React.lazy(() => importWithRetry(() => import('./DramaWorkspace')))
type Request = { taskId?: string; openSkill?: boolean }
type View = { request: Request; ownerDocument?: Document }

export function DramaConversationEntry({ projectId }: { projectId: string }) {
  const [view, setView] = React.useState<View>()
  const popup = React.useRef<Window | null>(null)
  const close = React.useCallback(() => {
    popup.current?.close()
    setView(undefined)
  }, [])
  React.useEffect(() => {
    let cleanup: (() => void) | undefined
    let attached: Document | undefined
    let checkTimer: number | undefined
    const bridge = getDesktopBridge()?.dramaAssets
    const syncDocument = () => {
      const child = popup.current
      if (!child) return
      if (child.closed) {
        cleanup?.()
        cleanup = undefined
        attached = undefined
        popup.current = null
        setView(undefined)
        return
      }
      const target = child.document
      if (target === attached || !target.body) return
      cleanup?.()
      attached = target
      const disconnect = prepareDramaPopup(child)
      // pagehide also fires on reload. Wait until the browser replaces the document or closes the window.
      const pageHidden = () => { checkTimer = window.setTimeout(syncDocument, 0) }
      const childView = target.defaultView!
      childView.addEventListener('pagehide', pageHidden, { once: true })
      cleanup = () => { disconnect(); childView.removeEventListener('pagehide', pageHidden) }
      setView(previous => previous && { ...previous, ownerDocument: target })
    }
    const unsubscribe = bridge?.onLibraryWindowChanged?.(syncDocument)
    const open = (event: Event) => {
      const args = (event as CustomEvent).detail
      if (args?.projectId !== projectId) return
      const intent = { taskId: typeof args.taskId === 'string' ? args.taskId : undefined, openSkill: args.openSkill === true }
      if (bridge?.focusWindow) {
        if (!popup.current || popup.current.closed) {
          popup.current = window.open('about:blank', 'oxlyc-drama-library', 'popup=yes')
        }
        if (popup.current) {
          syncDocument()
          bridge.focusWindow('library')
        }
      }
      const ownerDocument = popup.current?.document
      setView(previous => previous && previous.ownerDocument === ownerDocument && !intent.taskId && !intent.openSkill
        ? previous : { request: intent, ownerDocument })
    }
    window.addEventListener(DRAMA_OPEN_EVENT, open)
    return () => {
      window.removeEventListener(DRAMA_OPEN_EVENT, open)
      unsubscribe?.()
      window.clearTimeout(checkTimer)
      cleanup?.()
      popup.current?.close()
      popup.current = null
    }
  }, [projectId])
  if (!view) return null
  const { request, ownerDocument } = view
  return createPortal(
    <ChunkErrorBoundary label="全剧资产库" manualRecovery={(error, reload) =>
      <div className="drama-window-status" role="alert">
        <strong>全剧资产库未能打开</strong>
        <span>{isChunkLoadNetworkError(error) ? '资产库界面文件加载失败，重新加载工作台后可再打开。' : error.message}</span>
        <div><button type="button" onClick={close}>关闭</button><button type="button" onClick={reload}>重新加载工作台</button></div>
      </div>}>
      <React.Suspense fallback={<div className="drama-window-status" role="status">正在打开全剧资产库…</div>}>
        <DramaDocument.Provider value={ownerDocument}>
          <Workspace key={projectId} projectId={projectId} request={request} ownerDocument={ownerDocument} close={close} />
        </DramaDocument.Provider>
      </React.Suspense>
    </ChunkErrorBoundary>,
    (ownerDocument ?? document).body,
  )
}
