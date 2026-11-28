import { IconCheck, IconMinus } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'

/** Small tri-state checkbox shared by whole-list and per-category selection. */
export function ModelSelectionButton({ selected, total, scope, onClick }: {
  selected: number; total: number; scope: string; onClick: () => void
}) {
  const { t } = useTranslation()
  const checked = total > 0 && selected === total, mixed = selected > 0 && !checked
  return <button type="button" role="checkbox" aria-checked={mixed ? 'mixed' : checked} disabled={!total}
    aria-label={`${scope}：${t('onboardingProviders.modelControls.selectAll')}`}
    title={t(checked ? 'onboardingProviders.modelControls.selectNone' : 'onboardingProviders.modelControls.selectAll')}
    onClick={onClick} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-oxlyc-line px-2 py-0.5 text-micro text-oxlyc-ink-60 hover:border-oxlyc-accent disabled:opacity-40">
    <span aria-hidden="true" className={cn('inline-flex size-3.5 items-center justify-center rounded-sm border',
      checked || mixed ? 'border-oxlyc-accent bg-oxlyc-accent text-oxlyc-paper' : 'border-oxlyc-ink-30 text-transparent')}>
      {mixed ? <IconMinus size={11} stroke={2.5} /> : <IconCheck size={11} stroke={2.5} />}
    </span>
    {t('onboardingProviders.modelControls.selectAll')}
  </button>
}
