import { uiText } from '../../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconRubberStamp, IconSticker, IconX } from '@tabler/icons-react'
import { Tooltip, TooltipContent, TooltipTrigger, WorkbenchButton } from '../../../design'
import { STICKER_KINDS, type StickerKind } from './stickerCatalog'
import { StickerArt } from './StickerArt'
import './stickers.css'

export function CanvasStickerPicker({ active, open, rootRef, onToggle, onClose, onChoose }: {
  active: StickerKind | null; open: boolean; rootRef: React.RefObject<HTMLDivElement | null>
  onToggle: () => void; onClose: () => void; onChoose: (kind: StickerKind) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const menuId = React.useId()
  React.useEffect(() => {
    if (open) rootRef.current?.querySelector<HTMLButtonElement>('[data-sticker-choice]')?.focus()
  }, [open, rootRef])
  return <div className="canvas-sticker-control" ref={rootRef}>
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <WorkbenchButton aria-label={t(active ? 'canvasStickers.exit' : 'canvasStickers.title')}
          aria-pressed={Boolean(active)} aria-expanded={open} aria-controls={open ? menuId : undefined}
          data-canvas-sticker-toggle="true" data-active={active ? 'true' : undefined}
          className="canvas-sticker-toggle" onClick={onToggle}>
          {active ? <span className="canvas-sticker-toggle__reel">
            {[active, active === 'heart' ? 'star' as const : 'heart' as const, 'spark' as const].map((kind, index) =>
              <span className="canvas-sticker-toggle__frame" key={index}><StickerArt kind={kind} /></span>)}
          </span> : <IconSticker size={15} stroke={1.8} />}
        </WorkbenchButton>
      </TooltipTrigger>
      <TooltipContent side="top">{t(active ? 'canvasStickers.activeHint' : 'canvasStickers.hint')}</TooltipContent>
    </Tooltip>
    {open ? <div id={menuId} role="dialog" aria-label={t('canvasStickers.choose')} className="canvas-sticker-picker"
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-sticker-choice]'))
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : current + ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[event.key] || 0)
        buttons[(next + buttons.length) % buttons.length]?.focus()
      }}>
      <div className="canvas-sticker-picker__heading"><strong>{t('canvasStickers.choose')}</strong>
        <button type="button" aria-label={t('canvasStickers.close')} onClick={onClose}><IconX size={15} /></button></div>
      <div className="canvas-sticker-picker__grid">
        {STICKER_KINDS.map(kind => <button type="button" key={kind} data-sticker-choice={kind}
          aria-label={t(`canvasStickers.names.${kind}`)} onClick={event => { event.currentTarget.blur(); onChoose(kind) }}>
          <StickerArt kind={kind} /><span>{t(`canvasStickers.names.${kind}`)}</span>
        </button>)}
      </div>
      <div className="canvas-sticker-picker__footer">
        <span><IconRubberStamp size={14} aria-hidden="true" />{t('canvasStickers.stampHint')}</span>
        <span>{t('canvasStickers.exitHint')}</span>
      </div>
    </div> : null}
    {active ? <span role="status" className="canvas-sticker-mode-hint"><span />{t('canvasStickers.active')}<kbd>{uiText('esc')}</kbd></span> : null}
  </div>
}
