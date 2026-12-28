import { useTranslation } from 'react-i18next'
import { OxlycLoadingMark } from '../../design/identity'
import { WorkDotMatrix } from './WorkDotMatrix'
import { useWorkPatternEnabled } from './workDotMatrixPreference'

/** Only for indeterminate work. Queues, downloads and measured progress keep their own indicators. */
export function WorkActivityMark({ size, fallbackSize = size, label }: {
  size: number
  fallbackSize?: number
  label?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const usePattern = useWorkPatternEnabled()
  if (!usePattern) return <OxlycLoadingMark size={fallbackSize} label={label} />
  return (
    <span className="inline-grid shrink-0 place-items-center text-oxlyc-ink" aria-label={label ?? t('common.loading')} role="status">
      <WorkDotMatrix size={size} autoplay />
    </span>
  )
}
