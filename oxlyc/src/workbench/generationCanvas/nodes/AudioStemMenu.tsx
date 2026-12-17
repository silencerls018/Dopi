import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { stemSteps, type AudioAction } from '../../../../electron/shared/audioCleanup'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'

const icons = { instrumental: 'music', karaoke: 'vocals', drums: 'drums', bass: 'bass' } as const
const sizes = { instrumental: 67, karaoke: 53, drums: 30, bass: 30 }

export function AudioStemMenu({ disabled, start }: { disabled: boolean; start: (action: AudioAction) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const id = useId()
  const container = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const pointer = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', pointer, true)
    return () => document.removeEventListener('pointerdown', pointer, true)
  }, [open])
  return <div ref={container} className="audio-stems" onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button type="button" ref={button} aria-expanded={open} aria-controls={open ? id : undefined}
      aria-label={t('assetLibrary.cleanup.moreTitle')} className="node-toolbar__button audio-stems__toggle"
      disabled={disabled} onClick={() => setOpen(!open)}>
      {t('assetLibrary.cleanup.more')}<DotMatrixIcon name="chevron-down" size={12} />
    </button>
    {open && <div id={id} role="group" aria-label={t('assetLibrary.cleanup.stems')}
      className="node-toolbar__menu audio-stems__panel" onWheel={event => event.stopPropagation()}>
      <header><strong>{t('assetLibrary.cleanup.stems')}</strong><span>{t('assetLibrary.cleanup.preserved')}</span></header>
      {stemSteps.map(step => <button key={step} type="button" aria-label={t(`assetLibrary.cleanup.${step}`)}
        onClick={() => { setOpen(false); start(step) }} disabled={disabled} className="audio-stems__row">
        <span className="audio-stems__icon"><DotMatrixIcon name={icons[step]} size={18} /></span>
        <span><strong>{t(`assetLibrary.cleanup.${step}`)}</strong>
          <small>{t(`assetLibrary.cleanup.${step}Hint`)}</small></span>
        <span className="audio-stems__size">{sizes[step]} MB</span>
      </button>)}
      <footer>{t('assetLibrary.cleanup.firstUse')}</footer>
    </div>}
  </div>
}
