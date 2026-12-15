import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './sceneBlockingBatch.css'

const Content = lazy(() => import('./SceneBlockingBatch'))
export function SceneBlockingBatchEntry({
  projectId,
  onWritePrompts,
}: {
  projectId: string
  onWritePrompts?: () => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [open])
  function close() {
    dialog.current?.close()
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <>
      <button ref={trigger} type="button" onClick={() => setOpen(true)}>
        全剧站位图
      </button>
      {open &&
        trigger.current &&
        createPortal(
          <dialog
            ref={dialog}
            className="scene-blocking-dialog blocking-batch-dialog"
            aria-label="全剧站位图"
            onCancel={(event) => {
              event.preventDefault()
              close()
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <header>
              <strong>全剧站位图</strong>
              <button type="button" onClick={close} aria-label="关闭全剧站位图">
                关闭
              </button>
            </header>
            <Suspense fallback={<p role="status">正在读取剧本场次…</p>}>
              <Content
                key={projectId}
                projectId={projectId}
                onWritePrompts={
                  onWritePrompts &&
                  (() => {
                    close()
                    onWritePrompts()
                  })
                }
              />
            </Suspense>
          </dialog>,
          trigger.current.ownerDocument.body,
        )}
    </>
  )
}
