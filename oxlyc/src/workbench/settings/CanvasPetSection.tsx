import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design/forms'
import { PetSprite } from '../generationCanvas/components/pet/PetSprite'
import { setCanvasPetEnabled, useCanvasPetEnabled } from '../generationCanvas/components/pet/petPreference'
import { PET_NAME } from '../generationCanvas/components/pet/petWords'
import './canvasAppearanceSettings.css'

export function CanvasPetSection(): JSX.Element {
  const { t } = useTranslation()
  const id = useId()
  const enabled = useCanvasPetEnabled()
  return (
    <section data-canvas-pet-settings data-enabled={enabled} className="appearance-pet mb-5 flex items-center gap-3">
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
        </p>
      </div>
      <DesignSwitch id={id} checked={enabled} aria-describedby={`${id}-hint`}
        onChange={event => setCanvasPetEnabled(event.currentTarget.checked)} />
    </section>
  )
}
