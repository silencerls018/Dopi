import { assetText } from './assetText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { createPortal } from 'react-dom'
import { DRAMA_OPEN_EVENT, type DramaLibraryRequest } from '../../../electron/shared/dramaAnalysisTool'
import { getDesktopBridge } from '../../desktop/bridge'
import { DramaDocument, prepareDramaPopup } from './dramaPopup'
import { ChunkErrorBoundary } from '../../ui/ChunkErrorBoundary'
import { importWithRetry, isChunkLoadNetworkError } from '../../ui/chunkLoad'
import statusStyles from './dramaWindowStatus.css?inline'

const Workspace = React.lazy(() => importWithRetry(() => import('./DramaWorkspace')))
type View = { request: DramaLibraryRequest; ownerDocument?: Document }

export function DramaConversationEntry({ projectId }: { projectId: string }) {
  useTranslation()
  const [view, setView] = React.useState<View>()
  const popup = React.useRef<Window | null>(null)
  // Electron can release the child's IPC context while the opener still holds its WindowProxy.
  const closePopup = React.useCallback(() => {
    if (popup.current) getDesktopBridge()?.dramaAssets?.closeLibraryWindow?.()
  }, [])
  const close = React.useCallback(() => {
    closePopup()
    setView(undefined)
  }, [closePopup])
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
      const childView = target.defaultView
      if (target === attached || !target.body || !childView) return
      cleanup?.()
      attached = target
      const disconnect = prepareDramaPopup(child)
      // pagehide also fires on reload. Wait until the browser replaces the document or closes the window.
      const pageHidden = () => { checkTimer = window.setTimeout(syncDocument, 0) }
      childView.addEventListener('pagehide', pageHidden, { once: true })
      cleanup = () => { disconnect(); childView.removeEventListener('pagehide', pageHidden) }
      setView(previous => previous && { ...previous, ownerDocument: target })
    }
    const unsubscribe = bridge?.onLibraryWindowChanged?.(syncDocument)
    const open = (event: Event) => {
      const args = (event as CustomEvent).detail
      if (args?.projectId !== projectId) return
      const intent = { taskId: typeof args.taskId === 'string' ? args.taskId : undefined, openSkill: args.openSkill === true,
        openRewrite: args.openRewrite === true, openMissing: args.openMissing === true,
        assetId: typeof args.assetId === 'string' ? args.assetId : undefined }
      if (bridge?.focusWindow && bridge.closeLibraryWindow) {
        if (!popup.current || popup.current.closed) {
          popup.current = window.open('about:blank', 'oxlyc-drama-library', 'popup=yes')
        }
        if (popup.current) {
          syncDocument()
          bridge.focusWindow('library')
        }
      }
      const ownerDocument = popup.current?.document
      setView(previous => previous && previous.ownerDocument === ownerDocument && !intent.taskId && !intent.openSkill && !intent.openRewrite && !intent.openMissing && !intent.assetId
        ? previous : { request: intent, ownerDocument })
    }
    window.addEventListener(DRAMA_OPEN_EVENT, open)
    return () => {
      window.removeEventListener(DRAMA_OPEN_EVENT, open)
      unsubscribe?.()
      window.clearTimeout(checkTimer)
      cleanup?.()
      closePopup()
      popup.current = null
    }
  }, [projectId, closePopup])
  if (!view) return null
  const { request, ownerDocument } = view
  // The native window can replace its initial document before the lazy workspace commits.
  if (ownerDocument && !ownerDocument.defaultView) return null
  return createPortal(
    <>
      {/* Recovery must remain styled if the popup's copied stylesheets belong to a stale build. */}
      <style>{statusStyles}</style>
      <ChunkErrorBoundary label={assetText('全剧资产库')} manualRecovery={(error, reload) =>
        <div className="drama-window-status" role="alert">
          <strong>{assetText('全剧资产库未能打开')}</strong>
          <span>{isChunkLoadNetworkError(error) ? assetText('资产库界面文件加载失败，重新加载工作台后可再打开。') : error.message}</span>
          <div><button type="button" onClick={close}>{assetText('关闭')}</button><button type="button" onClick={reload}>{assetText('重新加载工作台')}</button></div>
        </div>}>
        <React.Suspense fallback={<div className="drama-window-status" role="status">{assetText('正在打开全剧资产库…')}</div>}>
          <DramaDocument.Provider value={ownerDocument}>
            <Workspace key={projectId} projectId={projectId} request={request} ownerDocument={ownerDocument} close={close} />
          </DramaDocument.Provider>
        </React.Suspense>
      </ChunkErrorBoundary>
    </>,
    (ownerDocument ?? document).body,
  )
}
