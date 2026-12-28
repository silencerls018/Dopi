import { assetText } from './assetText'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconChevronDown, IconX } from '@tabler/icons-react'
import './studioPickerRow.css'

type Props = {
  label: string
  value: string
  icon?: ReactNode
  badge?: string
  warning?: string
  disabled?: boolean
  onDismiss?: () => void
  children: (dismiss: () => void) => ReactNode
}

export function StudioPickerRow({ label, value, icon, badge, warning, disabled, onDismiss, children }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDialogElement>(null)
  const dismiss = () => {
    setOpen(false)
    onDismiss?.()
  }

  useLayoutEffect(() => {
    const button = trigger.current
    const dialog = popup.current
    const host = button?.ownerDocument.defaultView
    if (!open || !button || !dialog || !host) return
    // The library can live in its own window. Keep the menu inside that viewport,
    // including after a search, a directory expansion or a window resize.
    dialog.showModal()
    let preferredTop = 0
    const position = (align: boolean) => {
      const anchor = button.getBoundingClientRect()
      const { width, height } = dialog.getBoundingClientRect()
      // A shorter list of search results shouldn't make the search field jump.
      if (align) preferredTop = anchor.bottom + 7 + height <= host.innerHeight - 12 ? anchor.bottom + 7 : anchor.top - height - 7
      dialog.style.left = Math.max(12, Math.min(host.innerWidth - width - 12, anchor.right - width)) + 'px'
      dialog.style.top = Math.max(12, Math.min(host.innerHeight - height - 12, preferredTop)) + 'px'
    }
    const realign = () => position(true)
    realign()
    const observer = new host.ResizeObserver(() => position(false))
    observer.observe(dialog)
    host.addEventListener('resize', realign)
    dialog.querySelector<HTMLElement>('input[type="search"], input[type="radio"]:checked:enabled')?.focus({ preventScroll: true })
    return () => {
      observer.disconnect()
      host.removeEventListener('resize', realign)
      dialog.close()
      button.focus({ preventScroll: true })
    }
  }, [open])

  return <>
    <button ref={trigger} type="button" className="studio-picker-row" disabled={disabled} aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open ? id : undefined} title={warning || value} onClick={() => setOpen(true)}>
      <span className="studio-picker-label">{label}</span>
      <span className="studio-picker-value">
        {icon}<span>{value}</span>
        {badge && <small data-warning={!!warning}>{badge}</small>}
      </span>
      <IconChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <dialog className="studio-picker-dialog" id={id} ref={popup} aria-label={label}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss() }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.stopPropagation()
        event.preventDefault()
        dismiss()
      }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss()
      }}>
      <button type="button" className="studio-picker-close" aria-label={assetText('关闭') + ' ' + label} onClick={dismiss}>
        <IconX size={16} aria-hidden="true" />
      </button>
      {children(dismiss)}
    </dialog>}
  </>
}
