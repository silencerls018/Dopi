import { useTranslation } from 'react-i18next'
import { DEFAULT_FOLIAGE_OPTIONS, useCanvasFoliagePreference } from './canvasFoliagePreference'

export function CanvasFoliageControls({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const [options, update] = useCanvasFoliagePreference()
  return <div className="mt-3 space-y-3" data-foliage-controls>
    <p className="text-caption leading-relaxed text-oxlyc-ink-60">{t('generationCommon.canvasAppearance.foliageHint')}</p>
    {(['strength', 'viewX', 'viewY'] as const).map(key => <label key={key} className="block text-caption text-oxlyc-ink-60">
      <span className="flex justify-between gap-3"><span>{t(`generationCommon.canvasAppearance.foliage${key === 'strength' ? 'Strength' : key === 'viewX' ? 'Horizontal' : 'Vertical'}`)}</span>
        <output>{Math.round(options[key] * 100)}{key === 'strength' ? '%' : ''}</output></span>
      <input type="range" min={key === 'strength' ? 0 : -100} max={100} step={1} value={Math.round(options[key] * 100)}
        disabled={disabled} className="mt-2 block w-full accent-emerald-600" data-foliage-control={key}
        onChange={event => update({ ...options, [key]: Number(event.currentTarget.value) / 100 })} />
    </label>)}
    <button type="button" disabled={disabled} className="w-full rounded-oxlyc-sm border border-workbench-border px-3 py-2 text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05 disabled:opacity-50"
      onClick={() => update(DEFAULT_FOLIAGE_OPTIONS)}>{t('generationCommon.canvasAppearance.foliageReset')}</button>
  </div>
}
