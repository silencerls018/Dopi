import { useTranslation } from 'react-i18next'
import { OxlycSegmented } from '../../design/OxlycSegmented'
import { DEFAULT_PORTABLE_RUNTIME_SOURCE, type PortableRuntimeSource } from '../../../electron/shared/portableRuntime'

export function PortableRuntimeSourcePicker({ source = DEFAULT_PORTABLE_RUNTIME_SOURCE, disabled, onChange, compact = false }: {
  source?: PortableRuntimeSource
  disabled: boolean
  onChange: (source: PortableRuntimeSource) => void
  compact?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  if (compact) return <div className="flex flex-wrap items-center gap-2" data-runtime-source>
    <span className="text-micro text-oxlyc-ink-60">{t('portableRuntime.source')}</span>
    <div className="inline-flex rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 p-0.5" role="radiogroup" aria-label={t('portableRuntime.source')}>
      {(['cnb', 'github'] as const).map(value => <button key={value} type="button" role="radio" aria-checked={source === value} disabled={disabled}
        onClick={() => { if (!disabled && value !== source) onChange(value) }}
        className={`rounded-[calc(var(--oxlyc-radius-sm)-2px)] px-2.5 py-1 text-micro transition-colors disabled:opacity-40 ${source === value
          ? 'bg-oxlyc-paper text-oxlyc-ink shadow-oxlyc-sm' : 'text-oxlyc-ink-40 hover:text-oxlyc-ink'}`}>
        {value === 'github' ? 'GitHub' : 'CNB'}
      </button>)}
    </div>
  </div>
  return <div className="mt-4">
    <p className="mb-2 text-caption text-oxlyc-ink-60">{t('portableRuntime.source')}</p>
    <OxlycSegmented value={source} ariaLabel={t('portableRuntime.source')} className="max-w-xs"
      options={[
        { value: 'cnb', label: 'CNB', disabled },
        { value: 'github', label: 'GitHub', disabled },
      ]}
      onChange={value => { if (!disabled && (value === 'github' || value === 'cnb')) onChange(value) }} />
    <p className="mt-2 text-micro leading-relaxed text-oxlyc-ink-40">{t('portableRuntime.sourceHint')}</p>
  </div>
}
