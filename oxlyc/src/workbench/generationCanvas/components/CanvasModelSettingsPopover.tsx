import React from 'react'
import { createPortal } from 'react-dom'
import { IconAdjustmentsHorizontal, IconX } from '@tabler/icons-react'

/** Shares the model row; the panel floats above the composer without changing chat height. */
export function CanvasModelSettingsPopover({ modelId, name, summary, disabled, onOpen, closeWhen, children }: {
  modelId: string; name: string; summary?: string; disabled: boolean; onOpen?: () => void; closeWhen?: boolean; children: React.ReactNode
}): JSX.Element {
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null), panel = React.useRef<HTMLDivElement>(null)
  const id = React.useId()
  const [position, setPosition] = React.useState({ left: 8, top: 8, width: 300 })
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }) }
  React.useEffect(() => { setOpen(false) }, [modelId])
  React.useEffect(() => { if (disabled || closeWhen) setOpen(false) }, [disabled, closeWhen])
  React.useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      if (!trigger.current || !panel.current) return
      const rect = trigger.current.getBoundingClientRect(), width = Math.min(300, window.innerWidth - 16)
      const anchorTop = trigger.current.closest('.canvas-assistant__composer')?.getBoundingClientRect().top ?? rect.top
      const height = Math.min(panel.current.scrollHeight, window.innerHeight - 16)
      const next = { width, left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(anchorTop - height - 8, window.innerHeight - height - 8)) }
      setPosition(current => current.left === next.left && current.top === next.top && current.width === next.width ? current : next)
    }
    place()
    panel.current?.querySelector<HTMLElement>('button, select, input')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    if (panel.current) observer.observe(panel.current)
    if (trigger.current) observer.observe(trigger.current)
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { observer.disconnect(); window.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open])
  return <>
    <button ref={trigger} type="button" className="canvas-assistant__model-settings-trigger" aria-label="模型设置"
      aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open} disabled={disabled}
      title={summary ? `模型设置 · ${summary}` : '模型设置：推理强度与上下文窗口'} onClick={() => { if (!open) onOpen?.(); setOpen(value => !value) }}>
      <IconAdjustmentsHorizontal size={15} aria-hidden="true" />
    </button>
    {open && !closeWhen ? createPortal(<div ref={panel} id={id} role="dialog" aria-label="模型设置" data-canvas-wheel-lock="true"
      className="canvas-assistant__reasoning-menu canvas-assistant__model-settings" style={position}
      onPointerDown={event => event.stopPropagation()} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close() } }}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) && event.relatedTarget !== trigger.current) setOpen(false) }}>
      <div className="canvas-assistant__skill-heading"><strong title={name}>{name}</strong><button type="button" aria-label="关闭模型设置" onClick={close}><IconX size={14} /></button></div>
      {children}
    </div>, document.body) : null}
  </>
}
