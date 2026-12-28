import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconDownload, IconRefresh } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'

export function NodeAssetDownloadReport({ onRetry }: { onRetry: () => Promise<unknown> }): React.JSX.Element {
  const { t } = useTranslation()
  const [retrying, setRetrying] = React.useState(false)
  const handleRetry = React.useCallback(async () => {
    if (retrying) return
    setRetrying(true)
    try {
      await onRetry()
    } finally {
      setRetrying(false)
    }
  }, [onRetry, retrying])
  return (
    <div
      className={cn(
        'generation-node-download-error absolute inset-0 z-[5] grid place-items-center rounded-oxlyc p-4',
        'bg-oxlyc-paper/[0.96] border border-oxlyc-line',
      )}
      role="alert"
    >
      <div className="grid place-items-center gap-3 text-center">
        <span className="grid size-10 place-items-center rounded-full bg-oxlyc-ink-05 text-oxlyc-ink-60">
          <IconDownload size={20} stroke={1.8} />
        </span>
        <span className="text-body-sm font-semibold text-oxlyc-ink-80">
          {t('generationCommon.resultDownload.failed')}
        </span>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-full bg-oxlyc-ink px-3.5 py-1.5 text-micro font-medium text-oxlyc-paper"
          disabled={retrying}
          aria-busy={retrying}
          onClick={(event) => {
            event.stopPropagation()
            void handleRetry()
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <IconRefresh className={retrying ? 'animate-spin motion-reduce:animate-none' : undefined} size={13} stroke={2} />
          {t(retrying ? 'generationCommon.resultDownload.retrying' : 'generationCommon.resultDownload.retry')}
        </button>
      </div>
    </div>
  )
}
