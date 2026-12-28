import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { IconCheck, IconClipboard } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { BodyPortal } from '../../design/portal'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

type SelectedText = { text: string; x: number; y: number }

/** Scoped to the transcript; canvas menus and editable fields keep their own behavior. */
export function TextSelectionCopyMenu({ containerRef }: { containerRef: RefObject<HTMLElement | null> }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<SelectedText | null>(null)
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const menu = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const open = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null
      const selected = window.getSelection()
      if (target?.closest('input, textarea, [contenteditable="true"], button') || !selected?.rangeCount) return
      const range = selected.getRangeAt(0)
      const text = selected.toString()
      if (!text.trim() || !container.contains(range.startContainer) || !container.contains(range.endContainer)) return
      event.preventDefault()
      event.stopPropagation()
      const rect = range.getBoundingClientRect()
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setStatus('idle')
      setSelection({ text, x: event.clientX || rect.left, y: event.clientY || rect.bottom })
    }
    container.addEventListener('contextmenu', open)
    return () => container.removeEventListener('contextmenu', open)
  }, [containerRef])

  useLayoutEffect(() => {
    if (!selection || !menu.current) return
    const element = menu.current
    element.style.left = `${Math.max(8, Math.min(selection.x, window.innerWidth - element.offsetWidth - 8))}px`
    element.style.top = `${Math.max(8, Math.min(selection.y, window.innerHeight - element.offsetHeight - 8))}px`
  }, [selection, status])

  useEffect(() => {
    if (!selection) return
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    const dismiss = () => setSelection(null)
    const outside = (event: Event) => { if (!menu.current?.contains(event.target as Node)) dismiss() }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [selection])

  const close = () => { setSelection(null); previousFocus.current?.focus({ preventScroll: true }) }
  useEffect(() => {
    if (status !== 'copied' || !selection) return
    const timer = window.setTimeout(() => {
      setSelection(null)
      previousFocus.current?.focus({ preventScroll: true })
    }, 800)
    return () => window.clearTimeout(timer)
  }, [status, selection])

  if (!selection) return null
  const copy = async () => {
    try { setStatus(await copyTextToClipboard(selection.text) ? 'copied' : 'failed') }
    catch { setStatus('failed') }
  }
  return <BodyPortal><div ref={menu} role="menu" aria-label={t('creationAi.textCopy.selection')}
    className="fixed z-[10040] min-w-36 max-w-[calc(100vw-16px)] select-none rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-1 shadow-oxlyc-lg"
    style={{ left: selection.x, top: selection.y }}
    onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close() }
    }}>
    <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-1.5 text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05 focus-visible:bg-oxlyc-ink-05"
      onClick={() => { void copy() }}>
      {status === 'copied' ? <IconCheck size={15} aria-hidden="true" /> : <IconClipboard size={15} aria-hidden="true" />}
      <span aria-live="polite">{t(status === 'copied' ? 'creationAi.textCopy.copied' : 'creationAi.textCopy.copy')}</span>
    </button>
    {status === 'failed' ? <div role="alert" className="max-w-56 px-2 py-1 text-caption text-oxlyc-danger">{t('creationAi.textCopy.failed')}</div> : null}
  </div></BodyPortal>
}
