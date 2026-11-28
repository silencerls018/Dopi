import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

export function PromptCardMenu({ x, y, onClose, onEdit, onDelete }: {
  x: number; y: number; onClose: () => void; onEdit: () => void; onDelete: () => void
}) {
  const { t } = useTranslation()
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) onClose() }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onClose() }
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])
  return createPortal(
    <div ref={ref} role="menu" aria-label={uiText('promptActions')}
      className="prompt-library-menu fixed z-[4500] w-40 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-1.5 shadow-oxlyc-lg"
      style={{ left: Math.max(8, Math.min(x, window.innerWidth - 168)), top: Math.max(8, Math.min(y, window.innerHeight - 96)) }}
      onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const buttons = Array.from(ref.current?.querySelectorAll('button') ?? [])
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
        }
      }}>
      <button type="button" role="menuitem" className="h-9 w-full rounded px-3 text-left text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05 focus:bg-oxlyc-ink-05" onClick={() => { onClose(); onEdit() }}>{t('libraries.prompt.card.edit')}</button>
      <button type="button" role="menuitem" className="h-9 w-full rounded px-3 text-left text-caption text-oxlyc-danger hover:bg-oxlyc-ink-05 focus:bg-oxlyc-ink-05" onClick={() => { onClose(); onDelete() }}>{t('libraries.prompt.card.delete')}</button>
    </div>, document.body,
  )
}
