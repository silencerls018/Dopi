import React from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { IconArrowUpRight, IconCheck, IconChevronDown, IconFolders, IconX } from '@tabler/icons-react'
import { DRAMA_OPEN_EVENT } from '../../../../../electron/shared/dramaAnalysisTool'
import type { ScriptDelivery } from './useScriptDelivery'
import './petScriptTray.css'

type Props = { host: HTMLElement; projectId: string; delivery: ScriptDelivery; landed: number; en: boolean; nodeId?: string }
const categories = { character: ['角色', 'Role'], scene: ['场景', 'Set'], prop: ['道具', 'Prop'], unknown: ['资产', 'Asset'] }

export function PetScriptTray({ host, projectId, delivery, landed, en, nodeId }: Props) {
  const { t } = useTranslation()
  const panel = React.useRef<HTMLDivElement>(null)
  const button = React.useRef<HTMLButtonElement>(null)
  const [expanded, expand] = React.useState(false)
  const [closed, close] = React.useState(false)
  const { taskId, cards, mode, source, phase, active } = delivery
  const published = phase === 'published'
  const [confirmed, confirm] = React.useState(false)
  const observed = React.useRef(false)
  React.useEffect(() => {
    if (!published) { observed.current = true; return }
    if (!observed.current) return
    confirm(true)
    const timeout = window.setTimeout(() => confirm(false), 4500)
    return () => window.clearTimeout(timeout)
  }, [published])
  const count = Math.min(landed, cards.length)
  const visible = !closed && (published ? confirmed : !!cards.length)
  React.useLayoutEffect(() => {
    const el = panel.current
    if (!el || !visible) return
    const entry = host.closest('.workbench-shell')?.querySelector<HTMLElement>('.drama-entry')
    const strip = host.querySelector<HTMLElement>('.canvas-category-strip')
    const position = () => {
      const box = entry?.getBoundingClientRect()
      const viewport = host.getBoundingClientRect()
      const scale = viewport.width / host.clientWidth || 1
      const center = box?.width ? (box.left + box.width / 2 - viewport.left) / scale : 8
      const x = Math.max(8, Math.min(center - el.offsetWidth / 2, host.clientWidth - el.offsetWidth - 8))
      const nav = strip?.getBoundingClientRect()
      const overlaps = nav?.width && x < (nav.right - viewport.left) / scale + 8 &&
        x + el.offsetWidth > (nav.left - viewport.left) / scale - 8
      const below = overlaps ? (nav.bottom - viewport.top) / scale + 8 : 8
      el.style.left = x + 'px'
      el.style.top = Math.max(8, Math.min(below, host.clientHeight - el.offsetHeight - 12)) + 'px'
    }
    const resize = new ResizeObserver(position)
    for (const item of [el, host, entry, entry?.closest('.workbench-project-heading'), strip, strip?.parentElement]) {
      if (item) resize.observe(item)
    }
    position()
    return () => resize.disconnect()
  }, [host, visible, expanded])
  React.useEffect(() => {
    if (!expanded) return
    const outside = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node)) expand(false) }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [expanded])
  React.useEffect(() => {
    if (!visible || active || expanded || count < cards.length) return
    const timeout = window.setTimeout(() => close(true), 25000)
    return () => window.clearTimeout(timeout)
  }, [visible, active, expanded, count, cards.length])
  if (!visible) return null
  const title = mode === 'analysis' ? t('generationCommon.scriptDocument.inventory')
    : source === 'rewrite' ? t('generationCommon.scriptDocument.candidates') : t('generationCommon.scriptDocument.review')
  const icon = published && nodeId ? host.querySelector('.generation-canvas-v2-node[data-node-id="' + CSS.escape(nodeId) + '"] .script-document') : null
  if (published) return <>
    {icon && createPortal(<span className="pet-script-confirmed" aria-hidden="true"><IconCheck size={17} /></span>, icon)}
    {createPortal(<div ref={panel} role="status" className="pet-script-tray pet-script-tray__confirmed">
      <IconCheck size={16} />{t('generationCommon.scriptDocument.published')}
    </div>, host)}
  </>
  const open = () => {
    expand(false)
    window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId, taskId: delivery.previewTaskId ?? taskId,
      openSkill: source === 'library', openRewrite: source === 'rewrite' && !delivery.previewTaskId } }))
  }
  return createPortal(<div ref={panel} className="pet-script-tray" data-canvas-keyboard-lock="" data-canvas-pointer-lock="true"
    onKeyDown={e => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (expanded) { expand(false); button.current?.focus() } else close(true)
    }}>
    <div className="pet-script-tray__bar">
      <button data-pet-script-tray="" type="button" ref={button} aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <IconFolders size={17} />{title}<b key={count}>{count}</b><IconChevronDown size={13} />
      </button>
      <button type="button" aria-label={t('generationCommon.scriptDocument.hideTray')} onClick={() => close(true)}><IconX size={14} /></button>
    </div>
    {expanded && <>
      <ul>{cards.slice(0, count).map(card => <li key={card.id} title={card.name}>
        <span data-category={card.category}>{categories[card.category][en ? 1 : 0]}</span><strong>{card.name}</strong>
      </li>)}</ul>
      <button type="button" className="pet-script-tray__open" onClick={open}>
        {t('generationCommon.scriptDocument.openLibrary')}<IconArrowUpRight size={15} />
      </button>
    </>}
  </div>, host)
}
