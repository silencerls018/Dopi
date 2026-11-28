import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'

/** The studio lives in another document; both the portal and keyboard listener must live there. */
export function CThinkImagePreview({ url, host, onClose }: { url: string; host: HTMLElement; onClose: () => void }) {
  useTranslation()
  const closeButton = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    const owner = host.ownerDocument
    const previousFocus = owner.activeElement as HTMLElement | null
    closeButton.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } else if (event.key === 'Tab') {
        event.preventDefault()
        closeButton.current?.focus()
      }
    }
    owner.addEventListener('keydown', onKey, true)
    const ownerWindow = owner.defaultView
    ownerWindow?.addEventListener('beforeunload', onClose)
    return () => {
      owner.removeEventListener('keydown', onKey, true)
      ownerWindow?.removeEventListener('beforeunload', onClose)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [host, onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={uiText('enlargedGeneratedImagePreview')}
      className="fixed inset-0 z-[10020] flex items-center justify-center bg-oxlyc-media-ground/95 p-5"
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget && event.button === 0) onClose()
      }}
      onDoubleClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      <span className="pointer-events-none absolute left-5 top-5 rounded bg-black/60 px-3 py-2 text-xs text-white/65">
        {uiText('doubleClickTheImageOrPressEscTo')}</span>
      <button
        ref={closeButton}
        type="button"
        aria-label={uiText('closeEnlargedImagePreview')}
        className="absolute right-4 top-4 z-10 grid size-10 place-items-center rounded-full bg-black/70 text-white hover:bg-white/20 focus-visible:outline focus-visible:outline-oxlyc-media-success"
        onClick={onClose}
      >
        <IconX size={20} />
      </button>
      <img src={url} alt={uiText('originalGeneratedImage')} draggable={false} className="h-full w-full select-none object-contain" />
    </div>,
    host,
  )
}
