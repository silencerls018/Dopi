import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { getActiveWorkbenchProjectId } from '../project/workbenchProjectSession'
import { setCanvasPerformanceMode, useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'
import type { PreviewCacheInfo } from '../../../electron/media/previewCacheContract'

export function PreviewCacheSection(): React.JSX.Element {
  const { t } = useTranslation()
  const [info, setInfo] = React.useState<PreviewCacheInfo | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const projectId = getActiveWorkbenchProjectId()
  const api = getDesktopBridge()?.previewCache
  const enabled = useCanvasPerformanceStore((state) => state.enabled)
  React.useEffect(() => {
    let active = true
    if (!projectId || !api) return
    const refresh = () => { void api.info(projectId).then((value) => { if (active) setInfo(value) }).catch(() => { if (active) setError(t('settings.performance.failed')) }) }
    refresh()
    const timer = setInterval(refresh, 4000)
    return () => { active = false; clearInterval(timer) }
  }, [projectId, api, t])
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch { setError(t('settings.performance.failed')) } finally { setBusy(false) }
  }
  const configure = (directory: 'choose' | 'default') => run(async () => {
    if (!api || !projectId) return
    const resume = enabled
    await setCanvasPerformanceMode(false)
    setInfo(await api.configure({ projectId, directory }))
    if (resume) await setCanvasPerformanceMode(true)
  })
  const buttonClass = 'rounded-oxlyc-sm border border-oxlyc-ink-20 px-3 py-2 text-body-sm hover:bg-oxlyc-ink-05 disabled:opacity-50'
  return <section className="mb-6 space-y-3 rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper p-5">
    <h3 className="text-body font-semibold text-oxlyc-ink">{t('settings.performance.title')}</h3>
    <p className="text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.performance.hint')}</p>
    <DesignSwitch checked={enabled} disabled={busy || !api || !projectId} label={t('settings.performance.active')} onChange={(event) => { void run(() => setCanvasPerformanceMode(event.currentTarget.checked)) }} />
    {!projectId || !api ? <p className="text-caption text-oxlyc-ink-60">{t('settings.performance.noProject')}</p> : <>
      <p className="text-body-sm">{t('settings.performance.usage', { size: ((info?.bytes || 0) / 1024 / 1024).toFixed(1), count: info?.files || 0 })}</p>
      <p className="break-all text-body-sm text-oxlyc-ink-60">{info?.path || t('settings.performance.loading')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={buttonClass} onClick={() => { void configure('choose') }}>{t('settings.performance.choose')}</button>
        <button type="button" disabled={busy || !info?.directory} className={buttonClass} onClick={() => { void configure('default') }}>{t('settings.performance.defaultPath')}</button>
        <button type="button" disabled={busy} className={buttonClass} onClick={() => { void run(async () => { await setCanvasPerformanceMode(false); setInfo(await api.clear(projectId)) }) }}>{t('settings.performance.clear')}</button>
      </div>
      <DesignSwitch checked={info?.retainOnDisable ?? true} disabled={busy || !info} label={t('settings.performance.retain')} onChange={(event) => { const retainOnDisable = event.currentTarget.checked; void run(async () => setInfo(await api.configure({ projectId, retainOnDisable }))) }} />
      <p className="text-body-sm text-oxlyc-ink-60">{t('settings.performance.pathHint')}</p>
    </>}
    {error ? <p role="alert">{error}</p> : null}
  </section>
}
