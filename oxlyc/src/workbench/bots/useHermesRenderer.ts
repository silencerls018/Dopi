import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import type { PortableRuntimeSource, PortableRuntimeStatus } from '../../../electron/shared/portableRuntime'

/** The renderer URL is released only after its matching runtime is prepared. */
export function useHermesRenderer() {
  const { t } = useTranslation()
  const [url, setUrl] = useState(() => getDesktopBridge()?.bots?.rendererUrl ? '' : 'oxlyc-local://hermes/index.html')
  const [error, setError] = useState('')
  const [status, setStatus] = useState<PortableRuntimeStatus>()
  const [attempt, setAttempt] = useState(0)
  const [action, setAction] = useState(false)
  const [details, setDetails] = useState('')
  useEffect(() => {
    let active = true, loading = false, loaded = Boolean(url), readyQueued = false
    let latestStatus: PortableRuntimeStatus | undefined
    const bridge = getDesktopBridge()
    const load = (): void => {
      if (!active || loaded || loading || !bridge?.bots?.rendererUrl) return
      loading = true; setError('')
      void bridge.bots.rendererUrl().then(value => {
        if (active) { loaded = true; setUrl(value); setError('') }
      }).catch(cause => {
        if (!active) return
        if (String(cause).includes('RUNTIME_DOWNLOAD_REQUIRED')) {
          if (!readyQueued && latestStatus?.phase !== 'error') setStatus(previous => previous?.enabled && previous.phase !== 'missing'
            ? previous : { ...previous, enabled: true, phase: 'missing' })
          setError('')
        } else { setError('RUNTIME_RENDERER_UNAVAILABLE'); setDetails(cause instanceof Error ? cause.stack || cause.message : String(cause)) }
      }).finally(() => {
        loading = false
        if (active && readyQueued && !loaded) { readyQueued = false; load() }
        else readyQueued = false
      })
    }
    const onStatus = (value: PortableRuntimeStatus) => {
      if (!active) return
      latestStatus = value
      setStatus(value)
      // Recovery from settings can finish after the first request failed.
      // A mounted working frame is kept intact, preserving its drafts.
      if (value.phase === 'ready') {
        setError(''); setDetails('')
        if (loading && !loaded) readyQueued = true; else load()
      }
    }
    const unsubscribe = bridge?.agentRuntime?.portable?.onStatus(onStatus)
    void bridge?.agentRuntime?.portable?.status().then(onStatus).catch(() => {})
    load()
    return () => { active = false; unsubscribe?.() }
    // A successful frame is deliberately not reloaded by progress events.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])
  // A background start may fail after the caller left this page or after its
  // iframe URL was released. The main-process snapshot is authoritative then.
  const statusFailed = status?.enabled && status.phase === 'error'
  const sourceFailed = error === 'RUNTIME_DOWNLOAD_SOURCE_CHANGE_FAILED'
  const issue = sourceFailed ? t('portableRuntime.sourceFailed') : statusFailed ? status.message || t('portableRuntime.rendererFailed') :
    error ? (error === 'RUNTIME_RENDERER_UNAVAILABLE' ? t('portableRuntime.rendererFailed') : error) : ''
  const phase = status?.enabled && status.phase !== 'ready' ? status.phase : 'checking'
  const preparing = !url && !issue ? t(`portableRuntime.${phase}`) +
    (status?.phase === 'downloading' && status.total ? ` ${((status.bytes || 0) / 1024 ** 2).toFixed(1)} / ${(status.total / 1024 ** 2).toFixed(1)} MB` : '') : ''
  const busy = action || ['checking', 'downloading', 'verifying', 'starting'].includes(status?.phase || '')
  const changeSource = async (source: PortableRuntimeSource): Promise<void> => {
    const portable = getDesktopBridge()?.agentRuntime?.portable
    if (busy || !portable || source === (status?.source || 'github')) return
    setAction(true)
    try {
      setStatus(await portable.setSource(source))
      setError(''); setDetails('')
    } catch (cause) { setError('RUNTIME_DOWNLOAD_SOURCE_CHANGE_FAILED'); setDetails(cause instanceof Error ? cause.stack || cause.message : String(cause)) }
    finally { setAction(false) }
  }
  const download = async (repair = false): Promise<void> => {
    const portable = getDesktopBridge()?.agentRuntime?.portable
    if (busy || !portable) return
    setAction(true); setError(''); setDetails('')
    try {
      const result = await (repair ? portable.repair() : portable.prepare())
      if (!result.ok) { setError(result.error || t('portableRuntime.failed')); setDetails(result.details || '') }
      else setAttempt(value => value + 1)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setDetails(cause instanceof Error ? cause.stack || cause.message : String(cause)) }
    finally { setAction(false) }
  }
  return { url, error: issue, preparing, status, details: statusFailed && !sourceFailed ? status.details || status.error || details : details,
    busy, changeSource,
    download, retry: () => { void download() } }
}
