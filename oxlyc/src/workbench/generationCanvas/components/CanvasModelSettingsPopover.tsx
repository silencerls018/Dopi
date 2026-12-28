import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconAdjustmentsHorizontal, IconX } from '@tabler/icons-react'

/** Shares the model row; the panel floats above the composer without changing chat height. */
export function CanvasModelSettingsPopover({ modelId, name, summary, disabled, onOpen, closeWhen, children }: {
  modelId: string; name: string; summary?: string; disabled: boolean; onOpen?: () => void; closeWhen?: boolean; children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null), panel = React.useRef<HTMLDivElement>(null)
  const id = React.useId()
  const [position, setPosition] = React.useState({ left: 8, top: 8, width: 320 })
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }) }
  React.useEffect(() => { setOpen(false) }, [modelId])
  React.useEffect(() => { if (disabled || closeWhen) setOpen(false) }, [disabled, closeWhen])
  React.useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      if (!trigger.current || !panel.current) return
      const rect = trigger.current.getBoundingClientRect()
      const assistant = trigger.current.closest('.canvas-assistant')?.getBoundingClientRect()
      const left = Math.max(8, (assistant?.left ?? 0) + 8)
      const right = Math.min(window.innerWidth, assistant?.right ?? window.innerWidth) - 8
      const fits = right - left >= 240
      const width = Math.min(320, fits ? right - left : window.innerWidth - 16)
      const anchorTop = trigger.current.closest('.canvas-assistant__composer')?.getBoundingClientRect().top ?? rect.top
      const height = Math.min(panel.current.offsetHeight, window.innerHeight - 16)
      const next = { width, left: Math.max(fits ? left : 8, Math.min(rect.right - width, (fits ? right : window.innerWidth - 8) - width)),
        top: Math.max(8, Math.min(anchorTop - height - 8, window.innerHeight - height - 8)) }
      setPosition(current => current.left === next.left && current.top === next.top && current.width === next.width ? current : next)
    }
    place()
    const initial = panel.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? panel.current?.querySelector<HTMLElement>('section button, select')
    initial?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    if (panel.current) observer.observe(panel.current)
    if (trigger.current) observer.observe(trigger.current)
    const assistant = trigger.current?.closest('.canvas-assistant')
    if (assistant) observer.observe(assistant)
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { observer.disconnect(); window.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open])
  return <>
    <button ref={trigger} type="button" className="canvas-assistant__model-settings-trigger" aria-label={chatText('模型设置', 'Model settings')}
      aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open} disabled={disabled}
      title={summary ? chatText('模型设置 · {1}', 'Model settings · {1}', summary) : chatText('模型设置', 'Model settings')} onClick={() => { if (!open) onOpen?.(); setOpen(value => !value) }}>
      <IconAdjustmentsHorizontal size={15} aria-hidden="true" />
    </button>
    {open && !closeWhen ? createPortal(<div ref={panel} id={id} role="dialog" aria-label={chatText('模型设置', 'Model settings')} data-canvas-wheel-lock="true"
      className="canvas-assistant__model-settings" style={position}
      onPointerDown={event => event.stopPropagation()} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close() } }}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) && event.relatedTarget !== trigger.current) setOpen(false) }}>
      <div className="canvas-assistant__settings-heading"><strong title={name}>{name}</strong><button type="button" aria-label={chatText('关闭模型设置', 'Close model settings')} onClick={close}><IconX size={14} /></button></div>
      {children}
    </div>, document.body) : null}
  </>
}
