import { useTranslation } from 'react-i18next'
import { DesignProgress, WorkbenchButton } from '../../design'
import { PortableRuntimeError } from '../settings/PortableRuntimeError'
import { PortableRuntimeSourcePicker } from '../settings/PortableRuntimeSourcePicker'
import type { useHermesRenderer } from './useHermesRenderer'

export function HermesRuntimePreparation({ runtime }: { runtime: ReturnType<typeof useHermesRenderer> }): React.JSX.Element {
  const { t } = useTranslation()
  const status = runtime.status
  const switchAndRetry = runtime.switchAndRetry
  const progress = status?.total ? (status.bytes || 0) / status.total * 100 : undefined
  const missing = status?.enabled && status.phase === 'missing'
  return <div className="h-full min-h-32 overflow-auto p-5 text-oxlyc-ink">
    <div className="mx-auto max-w-xl rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 p-4">
      <h3 className="text-body-sm font-medium">{t('portableRuntime.title')}</h3>
      <p role="status" className="mt-2 text-caption text-oxlyc-ink-60">{runtime.error || (missing ? t('portableRuntime.hint') : runtime.preparing)}</p>
      {status?.enabled ? <PortableRuntimeSourcePicker source={status.source} disabled={runtime.busy} onChange={source => void runtime.changeSource(source)} /> : null}
      {status?.phase === 'downloading' ? <div className="mt-3"><DesignProgress value={progress ?? 0} color="blue" size="md" aria-label={t('portableRuntime.downloading')} /></div> : null}
      <PortableRuntimeError details={runtime.details} collapsed={!!status?.sourceFailure} />
      {missing || runtime.error || status?.phase === 'error' ? <div className="mt-4 flex flex-wrap gap-2">
        {switchAndRetry ? <WorkbenchButton variant="primary" disabled={runtime.busy} onClick={() => void switchAndRetry.run()}>
          {t('portableRuntime.switchAndRetry', { source: switchAndRetry.source })}
        </WorkbenchButton> : null}
        <WorkbenchButton variant={switchAndRetry ? 'default' : 'primary'} disabled={runtime.busy} onClick={() => void runtime.download()}>{t(missing ? 'portableRuntime.prepare' : 'portableRuntime.retry')}</WorkbenchButton>
        {runtime.canRepair ? <WorkbenchButton disabled={runtime.busy} onClick={() => void runtime.download(true)}>{t('portableRuntime.repair')}</WorkbenchButton> : null}
      </div> : null}
    </div>
  </div>
}
