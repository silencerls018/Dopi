import React from 'react'
import { IconBolt } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../desktop/bridge'
import { installCanvasPreviewScheduler, setCanvasPerformanceMode, useCanvasPerformanceStore } from './canvasPerformanceStore'
import './canvasPerformanceEffects.css'

export function PerformanceModeButton(): React.JSX.Element | null {
  const { t } = useTranslation()
  const enabled = useCanvasPerformanceStore((state) => state.enabled)
  const completed = useCanvasPerformanceStore((state) => state.completed)
  const cached = useCanvasPerformanceStore((state) => state.cached)
  const checking = useCanvasPerformanceStore((state) => state.checking)
  const failed = useCanvasPerformanceStore((state) => state.failed)
  const total = useCanvasPerformanceStore((state) => state.total)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  React.useEffect(installCanvasPreviewScheduler, [])
  React.useLayoutEffect(() => {
    // One mode-level update, not a subscription on every node. Never modify node data.
    if (enabled) document.documentElement.setAttribute('data-canvas-performance', 'true')
    else document.documentElement.removeAttribute('data-canvas-performance')
    return () => document.documentElement.removeAttribute('data-canvas-performance')
  }, [enabled])
  if (!getDesktopBridge()?.previewCache) return null
  const label = t(enabled ? 'settings.performance.exit' : 'settings.performance.enter')
  const progress = enabled && total ? t('settings.performance.progress', { completed, cached, total, failed }) : ''
  return <button type="button" disabled={busy} aria-label={label} aria-pressed={enabled} title={[label, progress, error].filter(Boolean).join('\n')}
    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-oxlyc-sm border border-transparent px-2 text-body-sm hover:bg-oxlyc-ink-05"
    style={{ color: enabled ? 'var(--oxlyc-accent)' : 'var(--oxlyc-ink-60)' }}
    onClick={() => { setError(''); setBusy(true); void setCanvasPerformanceMode(!enabled).catch(() => setError(t('settings.performance.failed'))).finally(() => setBusy(false)) }}>
    <IconBolt size={17} />
    <span className="performance-mode-label">{t(enabled ? 'settings.performance.active' : 'settings.performance.enter')}</span>
    {enabled && checking > 0 ? <span>{t('settings.performance.readCache')}</span>
      : enabled && total > completed + cached + failed ? <span>{t('settings.performance.generating', { done: completed + cached + failed, total })}</span>
        : null}
  </button>
}
