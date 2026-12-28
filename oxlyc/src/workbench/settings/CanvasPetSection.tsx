import { useId, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design/forms'
import { OxlycSegmented } from '../../design/OxlycSegmented'
import { PetSprite } from '../generationCanvas/components/pet/PetSprite'
import {
  PET_SCALE, setCanvasPetEnabled, setCanvasPetScale, setPetHandoffEffect,
  useCanvasPetEnabled, useCanvasPetScale, usePetHandoffEffect,
} from '../generationCanvas/components/pet/petPreference'
import { PET_NAME } from '../generationCanvas/components/pet/petWords'
import { useFlowPauseReason } from '../generationCanvas/components/useFlowPaused'
import './canvasAppearanceSettings.css'

const previewSize = 54

function PetHandoffControl() {
  const { t } = useTranslation()
  const effect = usePetHandoffEffect()
  const title = t('settings.general.canvasPetHandoff')
  return <div className="pet-handoff">
    <div className="min-w-0">
      <div className="text-body-sm font-medium text-oxlyc-ink">{title}</div>
      <p className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">
        {effect === 'throw' ? t('settings.general.canvasPetThrowHint') : t('settings.general.canvasPetWireHint')}
      </p>
    </div>
    <OxlycSegmented ariaLabel={title} value={effect}
      onChange={value => setPetHandoffEffect(value === 'throw' ? 'throw' : 'wire')}
      options={[
        { value: 'wire', label: t('settings.general.canvasPetWire') },
        { value: 'throw', label: t('settings.general.canvasPetThrow') },
      ]} />
  </div>
}

function PetSizeControl() {
  const { t } = useTranslation()
  const id = useId()
  const scale = useCanvasPetScale()
  const progress = (scale - PET_SCALE.min) / (PET_SCALE.max - PET_SCALE.min)
  const value = scale.toFixed(1) + '×'
  return <div className="pet-size">
    <div className="pet-size__control">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-body-sm font-medium">{t('settings.general.canvasPetSize')}</label>
        <output htmlFor={id}>{value}</output>
      </div>
      <div className="appearance-speed flex">
        <input id={id} type="range" {...PET_SCALE} value={scale} aria-valuetext={value}
          aria-describedby={id + '-hint'} style={{ '--progress': progress * 100 + '%' } as CSSProperties}
          onChange={e => setCanvasPetScale(e.currentTarget.valueAsNumber)} />
      </div>
      <div className="pet-size__stops">
        {[1, 2, 3].map(n => <button key={n} type="button" aria-pressed={scale === n}
          onClick={() => setCanvasPetScale(n)}>{n}×</button>)}
      </div>
      <span className="text-caption text-oxlyc-ink-60" id={id + '-hint'}>{t('settings.general.canvasPetSizeHint')}</span>
    </div>
    <div className="pet-size__comparison" aria-hidden="true"
      style={{ '--lift': (PET_SCALE.max - scale) * previewSize / 2 + 'px' } as CSSProperties}>
      <div><PetSprite pose="idle" size={previewSize} /><span>{t('settings.general.canvasPetOriginal')} · 1×</span></div>
      <div><PetSprite pose="idle" size={previewSize * scale} /><span>{t('settings.general.canvasPetCurrent')} · {value}</span></div>
    </div>
  </div>
}

export function CanvasPetSection(): React.JSX.Element {
  const { t } = useTranslation()
  const id = useId()
  const enabled = useCanvasPetEnabled()
  const pauseReason = useFlowPauseReason()
  return (
    <section data-canvas-pet-settings data-enabled={enabled} className="appearance-pet mb-5">
      <div className="flex items-center gap-3">
        <div className="appearance-pet__preview" aria-hidden="true">
          <PetSprite pose={enabled ? 'wink' : 'wave'} size={68} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="mb-1.5 flex flex-wrap items-center gap-2 text-body-sm font-medium text-oxlyc-ink">
            <label htmlFor={id} className="cursor-pointer">{t('settings.general.canvasPet')}</label>
            <span className="appearance-pet__name">{PET_NAME}</span>
          </h3>
          <p id={`${id}-hint`} className="text-caption leading-relaxed text-oxlyc-ink-60">
            {t('settings.general.canvasPetHint')}
            {enabled && pauseReason && <span className="block">{t(`settings.general.motionPause.${pauseReason}`)}</span>}
          </p>
        </div>
        <DesignSwitch id={id} checked={enabled} aria-describedby={`${id}-hint`}
          onChange={event => setCanvasPetEnabled(event.currentTarget.checked)} />
      </div>
      {enabled && <><PetSizeControl /><PetHandoffControl /></>}
    </section>
  )
}
