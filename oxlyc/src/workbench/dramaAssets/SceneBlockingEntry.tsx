import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconFocusCentered, IconX } from '@tabler/icons-react'
import { DRAMA_OPEN_EVENT } from '../../../electron/shared/dramaAnalysisTool'
import { SceneBlockingBatchEntry } from './SceneBlockingBatchEntry'
import { prepareAllBlocking, prepareShotBlocking } from './blockingAssistantTask'
import { OPEN_SCENE_BLOCKING, type BlockingEntryScope } from './blockingEntryEvent'
import './sceneBlocking.css'

export { OPEN_SCENE_BLOCKING, type BlockingEntryScope } from './blockingEntryEvent'
const Editor = lazy(() => import('./SceneBlockingEditor'))

export function SceneBlockingEntry({ eventOnly, enterCanvas, projectId, canvasId, sceneId, sceneName, nodeId, phase }: BlockingEntryScope & { eventOnly?: boolean; enterCanvas?: () => void }) {
  const scope = useMemo(() => ({ projectId, canvasId, sceneId, sceneName, nodeId, phase }),
    [projectId, canvasId, sceneId, sceneName, nodeId, phase])
  const [request, setRequest] = useState<BlockingEntryScope | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!eventOnly) return
    const open = (ev: Event) => {
      const detail = (ev as CustomEvent<BlockingEntryScope>).detail
      if (detail?.projectId === scope.projectId && (!detail.canvasId || detail.canvasId === scope.canvasId)) {
        returnFocus.current = ev.target instanceof HTMLElement ? ev.target : null
        setRequest(detail.sceneId || detail.canvasId ? detail : scope)
      }
    }
    window.addEventListener(OPEN_SCENE_BLOCKING, open)
    return () => window.removeEventListener(OPEN_SCENE_BLOCKING, open)
  }, [eventOnly, scope])
  useEffect(() => {
    if (request && dialog.current && !dialog.current.open) {
      dialog.current.showModal()
      dialog.current.focus({ preventScroll: true })
    }
  }, [request])
  const close = () => {
    dialog.current?.close()
    setRequest(null)
    const target = returnFocus.current?.isConnected ? returnFocus.current : trigger.current
    target?.focus({ preventScroll: true })
    returnFocus.current = null
  }
  const host = request && (returnFocus.current?.ownerDocument ?? trigger.current?.ownerDocument ?? document)
  return <>
    {!eventOnly && <button type="button" ref={trigger} onClick={() => setRequest(scope)} aria-label="本场站位图" title="本场站位图">
      <IconFocusCentered size={16} aria-hidden="true" /><span>站位图</span>
    </button>}
    {request && host && createPortal(<dialog ref={dialog} className="scene-blocking-dialog" aria-label="人物站位图"
      onCancel={e => { e.preventDefault(); close() }} onKeyDown={e => e.stopPropagation()}>
      <header><div><IconFocusCentered size={20} aria-hidden /><strong>人物站位图</strong></div>
        <div><SceneBlockingBatchEntry projectId={request.projectId} onWritePrompts={() => {
          prepareAllBlocking(request.projectId, !!eventOnly)
          close()
          enterCanvas?.()
        }} />
          <button type="button" className="blocking-close" onClick={close} aria-label="关闭站位图" title="关闭"><IconX size={19} aria-hidden /></button></div></header>
      <Suspense fallback={<p role="status">正在载入站位图…</p>}>
        <Editor key={[request.projectId, request.canvasId, request.sceneId, request.nodeId, request.phase].join(':')} {...request}
          onDrawShot={eventOnly && request.canvasId ? id => {
            if (!prepareShotBlocking(request.projectId, request.canvasId!, id)) return false
            close()
            return true
          } : undefined}
          ownerDocument={host} openLibrary={() => { close(); window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId: request.projectId } })) }} />
      </Suspense>
    </dialog>, host.body)}
  </>
}
