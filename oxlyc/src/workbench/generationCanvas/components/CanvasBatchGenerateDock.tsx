import { IconPlayerPlay } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'


export function CanvasBatchGenerateDock(props: {
  eligibleIds: readonly string[]
  generate: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const eligibleCount = props.eligibleIds.length
  const generateLabel = t('generationCommon.production.generateAll', { count: eligibleCount })
  return (
    <div
      className={cn(
        'generation-canvas-v2__production-dock',
        'inline-flex flex-wrap items-center gap-1',
        'pointer-events-auto',
      )}
      role="toolbar"
      aria-label={t('generationCommon.production.aria')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        data-storyboard-run-all="true"
        data-batch-scope="all"
        className={cn(
          'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-workbench-control border-0 px-2.5 text-xs font-medium',
          'bg-transparent text-oxlyc-ink transition-colors duration-[var(--oxlyc-transition-fast)]',
          eligibleCount > 0 ? 'cursor-pointer hover:bg-workbench-hover' : 'cursor-not-allowed opacity-45',
        )}
        disabled={eligibleCount === 0}
        title={eligibleCount === 0 ? t('generationCommon.production.noPending') : generateLabel}
        onClick={props.generate}
      >
        <IconPlayerPlay size={14} stroke={1.6} aria-hidden />
        {generateLabel}
      </button>
    </div>
  )
}
