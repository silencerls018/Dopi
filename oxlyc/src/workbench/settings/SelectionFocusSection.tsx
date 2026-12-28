import { useId } from 'react'
import { IconCheck, IconRotate } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { connectionHighlightColorValue, useConnectionHighlightColor } from '../generationCanvas/components/connectionHighlightPreference'
import {
  DEFAULT_SELECTION_FOCUS_MODE,
  SELECTION_FOCUS_MODES,
  setSelectionFocusMode,
  useSelectionFocusMode,
} from '../generationCanvas/components/selectionFocusPreference'
import { AppearanceLandscape } from './AppearanceLandscape'
import './canvasAppearanceSettings.css'

export function SelectionFocusSection(): React.JSX.Element {
  const { t } = useTranslation()
  const name = useId()
  const selected = useSelectionFocusMode()
  const highlight = useConnectionHighlightColor()
  return (
    <section data-selection-focus-settings className="appearance-focus mt-5 border-t border-oxlyc-line pt-4" aria-labelledby={name}>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <h3 id={name} className="text-body-sm font-medium text-oxlyc-ink">{t('settings.general.selectionFocus.title')}</h3>
        <button type="button" onClick={() => setSelectionFocusMode(DEFAULT_SELECTION_FOCUS_MODE)}
          aria-label={t('settings.general.selectionFocus.restoreAria')}
          className="flex items-center gap-1 text-caption text-oxlyc-ink-60 hover:text-oxlyc-accent">
          <IconRotate size={14} stroke={1.7} aria-hidden="true" />{t('settings.general.selectionFocus.restore')}
        </button>
      </div>
      <p id={`${name}-hint`} className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.general.selectionFocus.hint')}</p>
      <div className="appearance-focus__choices" role="radiogroup" aria-labelledby={name} aria-describedby={`${name}-hint`}>
        {SELECTION_FOCUS_MODES.map(mode => (
          <label key={mode} className={cn('appearance-focus__choice relative flex min-w-0 flex-col items-center gap-2 rounded-oxlyc-sm border px-1 py-2.5 text-center text-caption transition-colors',
            selected === mode ? 'border-oxlyc-accent bg-oxlyc-accent/10 font-semibold text-oxlyc-accent'
              : 'border-oxlyc-line bg-oxlyc-ink-05/40 text-oxlyc-ink-80 hover:border-oxlyc-accent/60 hover:bg-oxlyc-ink-05')}>
            <input type="radio" data-selection-focus-mode={mode} name={name} value={mode} checked={selected === mode}
              title={t(`settings.general.selectionFocus.descriptions.${mode}`)} onChange={() => setSelectionFocusMode(mode)} />
            <span className="appearance-focus__sample" data-focus-sample={mode} aria-hidden="true"
              style={mode === 'link' ? { color: connectionHighlightColorValue(highlight, true) } : undefined}>
              {mode !== 'wire' && <AppearanceLandscape />}
              {mode === 'depth' && <AppearanceLandscape night />}
            </span>
            <span>{t(`settings.general.selectionFocus.modes.${mode}`)}</span>
            {selected === mode && <span className="absolute left-1 top-1 grid size-4 place-items-center rounded-full bg-oxlyc-accent text-oxlyc-paper" aria-hidden="true">
              <IconCheck size={11} stroke={3} />
            </span>}
          </label>
        ))}
      </div>
    </section>
  )
}
