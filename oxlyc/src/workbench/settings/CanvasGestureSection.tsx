/** 当前固定的画布滚轮操作说明。 */
import { useTranslation } from 'react-i18next'

export function CanvasGestureSection(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="mt-5 border-t border-oxlyc-line pt-4">
      <div className="mb-1.5 text-body-sm text-oxlyc-ink">{t('settings.general.canvasGesture')}</div>
      <div className="text-caption leading-relaxed text-oxlyc-ink-40">{t('settings.general.canvasGestureHint')}</div>
    </div>
  )
}
