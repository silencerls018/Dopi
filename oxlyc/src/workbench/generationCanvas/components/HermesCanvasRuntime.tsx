import { IconDownload, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_PORTABLE_RUNTIME_SOURCE, type PortableRuntimeSource } from '../../../../electron/shared/portableRuntime'
import type { useHermesCanvasRuntime } from './useHermesCanvasRuntime'

export function HermesRuntimeNotice({ runtime }: { runtime: ReturnType<typeof useHermesCanvasRuntime> }) {
  const { t } = useTranslation()
  if (runtime.ready) return null
  const { status, issue, action } = runtime
  const phase = status?.phase ?? 'checking'
  const failed = phase === 'error' || !!issue
  const busy = !!action || (!failed && phase !== 'missing')
  const downloading = phase === 'downloading'
  const percent = downloading && status?.total ? Math.floor((status.bytes ?? 0) * 100 / status.total) : status?.percent
  const message = action === 'prepare' && (phase === 'missing' || phase === 'error') ? t('portableRuntime.checking')
    : issue === 'status' ? t('portableRuntime.canvasCheckFailed')
    : issue === 'source' ? t('portableRuntime.sourceFailed')
    : failed ? status?.message || t('portableRuntime.canvasFailed')
    : phase === 'verifying' ? t('portableRuntime.canvasVerifying')
    : phase === 'missing' ? t(status?.bundled ? 'portableRuntime.canvasBundled' : 'portableRuntime.canvasFirstUse')
    : t(`portableRuntime.${phase}`)
  return <div data-hermes-runtime={phase}>
    <span role={failed && !busy ? 'alert' : 'status'}>{message}</span>
    {busy ? <div className="canvas-assistant__runtime-progress">
      <progress max={100} value={percent} aria-label={message} />
      {downloading && status?.total ? <span>{t('portableRuntime.bytes', {
        done: ((status.bytes ?? 0) / 1024 ** 2).toFixed(1), total: (status.total / 1024 ** 2).toFixed(1),
      })}</span> : percent !== undefined && <span>{Math.round(percent)}%</span>}
    </div> : <div className="canvas-assistant__runtime-actions">
      {status && issue !== 'status' && !status.bundled && !status.version && status.distribution !== 'official' &&
        <select aria-label={t('portableRuntime.source')} title={t('portableRuntime.sourceHint')}
          value={status.source ?? DEFAULT_PORTABLE_RUNTIME_SOURCE} onChange={event => void runtime.run(event.currentTarget.value as PortableRuntimeSource)}>
          <option value="cnb">CNB</option><option value="github">{t('portableRuntime.legacySource')}</option>
        </select>}
      <button type="button" onClick={() => void (issue === 'status' ? runtime.refresh() : runtime.run())}>
        {failed ? <IconRefresh size={14} /> : <IconDownload size={14} />}
        {t(failed ? 'portableRuntime.retry' : status?.bundled ? 'portableRuntime.canvasInstall' : 'portableRuntime.canvasDownload')}
      </button>
    </div>}
  </div>
}
