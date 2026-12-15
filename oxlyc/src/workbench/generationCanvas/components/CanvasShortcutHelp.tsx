import { useTranslation } from 'react-i18next'
import { IconHelp } from '@tabler/icons-react'

const gestures = [
  ['zoom', 'Ctrl', 'wheel'],
  ['panX', 'Shift', 'wheel'],
  ['panY', null, 'wheel'],
  ['pan', null, 'drag'],
  ['marquee', 'Shift', 'drag'],
] as const

export function CanvasShortcutHelp() {
  const { t } = useTranslation()
  return (
    <details className="mb-3" data-canvas-shortcuts>
      <summary className="flex w-fit cursor-pointer items-center gap-1 text-body-sm text-oxlyc-ink-60 hover:text-oxlyc-ink">
        <IconHelp size={15} aria-hidden="true" />
        {t('generationCommon.canvasAppearance.shortcuts')}
      </summary>
      <dl className="mt-2 space-y-2 rounded-oxlyc border border-workbench-border bg-oxlyc-bg p-3 text-caption">
        {gestures.map(([action, modifier, gesture]) => (
          <div key={action} className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-oxlyc-ink-60">{t(`generationCommon.canvasAppearance.${action}`)}</dt>
            <dd className="text-oxlyc-ink">
              {modifier && <><kbd className="rounded border border-workbench-border bg-oxlyc-paper px-1">{modifier}</kbd> + </>}
              {t(`generationCommon.canvasAppearance.${gesture}`)}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
