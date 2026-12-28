import React from 'react'
import { createPortal } from 'react-dom'
import { IconChevronDown, IconLayoutGrid } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { runSelectionTidy } from './selectionTidyFeedback'

export function SelectionTidyOptions({ nodeIds, onClose }: { nodeIds: readonly string[]; onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return <>{(['time', 'type'] as const).map(mode => <button key={mode} type="button" role="menuitem" data-selection-tidy-mode={mode}
    className="block w-full rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05 focus-visible:bg-oxlyc-ink-05"
    onClick={() => { onClose(); runSelectionTidy(nodeIds, mode) }}>
    <span className="block">{t(`generationCommon.selectionTidy.${mode}`)}</span>
    <span className="mt-0.5 block text-micro text-oxlyc-ink-60">{t(`generationCommon.selectionTidy.${mode}Hint`)}</span>
  </button>)}</>
}

export function SelectionTidyMenuButton(): React.JSX.Element {
  const { t } = useTranslation()
  const id = React.useId()
  const trigger = React.useRef<HTMLButtonElement>(null)
  const menu = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState<{ x: number; y: number; nodeIds: string[] } | null>(null)
  const close = () => { setOpen(null); trigger.current?.focus({ preventScroll: true }) }
  React.useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(null)
    }
    const dismiss = () => setOpen(null)
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) dismiss() }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('blur', dismiss)
    const unsubscribe = useGenerationCanvasStore.subscribe((state, previous) => {
      if (state.selectedNodeIds !== previous.selectedNodeIds) dismiss()
    })
    return () => {
      unsubscribe()
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [open])
  return <>
    <button ref={trigger} type="button" data-selection-tidy="true" aria-haspopup="menu" aria-expanded={Boolean(open)} aria-controls={open ? id : undefined}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-oxlyc-sm px-2 text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
      onClick={() => {
        if (open) { setOpen(null); return }
        const rect = trigger.current!.getBoundingClientRect()
        setOpen({ x: Math.max(8, Math.min(rect.left, window.innerWidth - 248)),
          y: Math.max(8, rect.bottom + 144 <= window.innerHeight ? rect.bottom + 6 : rect.top - 138),
          nodeIds: [...useGenerationCanvasStore.getState().selectedNodeIds] })
      }}>
      <IconLayoutGrid size={16} aria-hidden="true" />{t('generationCommon.selectionTidy.action')}<IconChevronDown size={12} aria-hidden="true" />
    </button>
    {open ? createPortal(<div ref={menu} id={id} role="menu" data-selection-tidy-menu="true" aria-label={t('generationCommon.selectionTidy.action')}
      className="fixed z-[10040] w-60 max-h-[calc(100vh-16px)] overflow-y-auto rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-1.5 shadow-oxlyc-lg"
      style={{ left: open.x, top: open.y }} onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        const buttons = [...menu.current!.querySelectorAll<HTMLButtonElement>('button')]
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (event.key === 'Escape' || event.key === 'Tab') { close(); event.stopPropagation(); return }
        const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1
        if (next >= 0) { event.preventDefault(); event.stopPropagation(); buttons[next]?.focus() }
      }}>
      <SelectionTidyOptions nodeIds={open.nodeIds} onClose={close} />
    </div>, document.body) : null}
  </>
}
