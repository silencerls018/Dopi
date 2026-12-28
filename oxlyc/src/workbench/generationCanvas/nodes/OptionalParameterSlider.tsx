import { useTranslation } from 'react-i18next'
import type { ModelParameterControl } from '../../../config/modelCatalogMeta'

/** A bounded optional value stays unset until the user moves the slider. */
export default function OptionalParameterSlider({ control, current, onChange }: {
  control: ModelParameterControl & { min: number; max: number }
  current: string
  onChange: (value: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const unset = control.optional && current === ''
  const parsed = Number(current)
  const value = Math.min(control.max, Math.max(control.min, Number.isFinite(parsed) ? parsed : control.min))
  return <div className="flex flex-col gap-1.5">
    <div className="flex items-center gap-3 min-w-0">
      <input type="range" className="flex-1 min-w-0" aria-label={control.label}
        aria-valuetext={unset ? t('generationCommon.parameters.providerDefault') : String(value)}
        aria-valuenow={value} value={value} min={control.min} max={control.max} step={control.step || 1}
        onChange={event => onChange(event.target.value)} onKeyDown={event => event.stopPropagation()}
        style={{ accentColor: 'var(--oxlyc-accent)', height: 16, cursor: 'pointer' }} />
      <span className="shrink-0 text-right text-caption text-oxlyc-ink-80 tabular-nums" style={{ minWidth: 28 }}>{unset ? t('generationCommon.parameters.auto') : current || value}</span>
    </div>
    <div className="flex items-center justify-between text-micro text-oxlyc-ink-60">
      <span>{control.min} – {control.max}</span>
      {control.optional ? <button type="button" disabled={unset} aria-label={`${control.label}：${t('generationCommon.parameters.resetDefault')}`}
        onClick={() => onChange('')}>{t('generationCommon.parameters.resetDefault')}</button> : null}
    </div>
  </div>
}
