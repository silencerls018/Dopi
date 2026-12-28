import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
        {t('runtime.sceneBlocking.allDiagrams')}
      </button>
      {open &&
        trigger.current &&
        createPortal(
          <dialog
            ref={dialog}
            className="scene-blocking-dialog blocking-batch-dialog"
            aria-label={t('runtime.sceneBlocking.allDiagrams')}
            onCancel={(event) => {
              event.preventDefault()
              close()
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <header>
              <strong>{t('runtime.sceneBlocking.allDiagrams')}</strong>
              <button type="button" onClick={close} aria-label={t('runtime.sceneBlocking.closeDiagrams')}>
                {t('runtime.sceneBlocking.close')}
              </button>
            </header>
            <Suspense fallback={<p role="status">{t('runtime.sceneBlocking.loadingScenes')}</p>}>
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
