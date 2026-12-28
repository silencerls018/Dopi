import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelParameterControl } from '../../../config/modelCatalogMeta'
import { OxlycSegmented } from '../../../design'

/** Only rendered when the provider contract explicitly declares random-by-omission. */
export default function SeedParameterControl({ control, current, lastSubmittedSeed, onChange }: {
  control: ModelParameterControl
  current: string
  lastSubmittedSeed?: number
  onChange: (value: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [fixed, setFixed] = useState(current !== '')
  const validPrevious = typeof lastSubmittedSeed === 'number' && Number.isInteger(lastSubmittedSeed)
    && lastSubmittedSeed >= (control.min ?? 0) && lastSubmittedSeed <= (control.max ?? Number.MAX_SAFE_INTEGER)
  const reuseSeed = (seed: number) => { setFixed(true); onChange(String(seed)) }
  return <div className="flex flex-col gap-2">
    <OxlycSegmented ariaLabel={t('generationCommon.parameters.seedMode')}
      value={fixed ? 'fixed' : 'random'} options={[
        { value: 'random', label: t('generationCommon.parameters.seedRandom') },
        { value: 'fixed', label: t('generationCommon.parameters.seedFixed') },
      ]} onChange={mode => {
        setFixed(mode === 'fixed')
        onChange(mode === 'random' ? '' : current || String(validPrevious ? lastSubmittedSeed : control.min ?? 0))
      }} />
    {fixed ? <label className="flex flex-col gap-1 text-micro text-oxlyc-ink-60">
      <input type="number" aria-label={control.label} min={control.min} max={control.max} step={1}
        className="bg-transparent border border-oxlyc-line rounded-oxlyc px-2.5 text-caption text-oxlyc-ink-80" style={{ height: 30 }}
        value={current} onChange={event => onChange(event.target.value)} onBlur={() => {
          const parsed = Number(current)
          const value = Number.isFinite(parsed) ? parsed : control.min ?? 0
          onChange(String(Math.min(control.max ?? Number.MAX_SAFE_INTEGER, Math.max(control.min ?? 0, Math.trunc(value)))))
        }} />
      <span>{control.min} – {control.max}</span>
    </label> : <div className="text-micro text-oxlyc-ink-60 leading-relaxed">{t('generationCommon.parameters.seedRandomUnknown')}</div>}
    {validPrevious ? <div className="flex flex-col items-start gap-1 text-micro text-oxlyc-ink-60">
      <span>{t('generationCommon.parameters.seedLastSubmitted', { seed: lastSubmittedSeed })}</span>
      <button type="button" className="text-oxlyc-accent" onClick={() => reuseSeed(lastSubmittedSeed)}>{t('generationCommon.parameters.seedReuse')}</button>
    </div> : null}
  </div>
}
