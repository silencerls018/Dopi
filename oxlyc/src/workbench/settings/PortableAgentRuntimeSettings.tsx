import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignProgress } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { DEFAULT_PORTABLE_RUNTIME_SOURCE, type PortableRuntimeSource, type PortableRuntimeStatus } from '../../../electron/shared/portableRuntime'
import { PortableRuntimeError } from './PortableRuntimeError'
import { AgentRuntimeUpdateError } from './AgentRuntimeUpdateError'
import { PortableRuntimeSourcePicker } from './PortableRuntimeSourcePicker'
import { AgentRuntimeSettingsCard, AgentRuntimeSettingsButton, AgentRuntimeUpdateChannel, type AgentRuntimeDisplay } from './AgentRuntimeSettingsCard'

type RuntimeBridge = NonNullable<NonNullable<ReturnType<typeof getDesktopBridge>>['agentRuntime']>
type UpdateTarget = Awaited<ReturnType<RuntimeBridge['checkUpdate']>>
type UpdateState = { phase: 'idle' | 'checking' | 'available' | 'up-to-date' | 'updating' | 'completed' | 'error'; percent: number; message?: string }

export function PortableAgentRuntimeSettings({ initial }: { initial: PortableRuntimeStatus }): React.JSX.Element {
  const { t } = useTranslation()
  const [status, setStatus] = React.useState(initial)
  const [runtime, setRuntime] = React.useState<AgentRuntimeDisplay>({ status: 'loading', issues: [] })
  const [update, setUpdate] = React.useState<UpdateState>({ phase: 'idle', percent: 0 })
  const [action, setAction] = React.useState<'check' | 'install' | 'source' | 'repair' | null>(null)
  const [channel, setChannel] = React.useState<'stable' | 'latest'>(() => {
    try { return window.localStorage.getItem('oxlyc:hermes-update-channel') === 'latest' ? 'latest' : 'stable' } catch { return 'stable' }
  })
  const [notice, setNotice] = React.useState('')
  const [details, setDetails] = React.useState('')
  const [target, setTarget] = React.useState<UpdateTarget | null>(null)
  const bridge = getDesktopBridge()?.agentRuntime
  const busy = action !== null || ['checking', 'downloading', 'verifying', 'starting'].includes(status.phase)
  const channelBusy = ['downloading', 'verifying', 'starting'].includes(status.phase) || (action !== 'check' && busy)
  const mounted = React.useRef(true)
  const requestGeneration = React.useRef(0)

  const probe = React.useCallback(async () => {
    if (!bridge) return
    setRuntime(value => ({ ...value, status: 'loading' }))
    try {
      const result = await bridge.probe()
      if (!mounted.current) return
      setRuntime(result)
      setDetails(result.status === 'ready' ? '' : result.details || result.issues.join('\n'))
    } catch (error) {
      if (!mounted.current) return
      setRuntime({ status: 'unavailable', issues: [error instanceof Error ? error.message : ''] })
    }
  }, [bridge])

  React.useEffect(() => {
    requestGeneration.current++
    mounted.current = true
    const unsubscribe = bridge?.portable?.onStatus(setStatus)
    const unsubscribeUpdate = bridge?.onUpdateEvent?.(event => {
      if (mounted.current) setUpdate({ phase: event.phase as UpdateState['phase'], percent: event.percent, message: event.message })
    })
    void bridge?.portable?.status().then(value => { if (mounted.current) setStatus(value) }).catch(() => {})
    return () => { mounted.current = false; unsubscribe?.(); unsubscribeUpdate?.() }
  }, [bridge])

  React.useEffect(() => { if (status.phase === 'ready') void probe() }, [status.phase, probe])
  React.useEffect(() => { requestGeneration.current++; setTarget(null); setNotice(''); setUpdate({ phase: 'idle', percent: 0 }) }, [status.source])

  async function perform(kind: 'install' | 'source' | 'repair', operation: () => Promise<void>): Promise<void> {
    if (busy) return
    setAction(kind); setNotice(''); setDetails('')
    try { await operation() }
    catch (error) { if (mounted.current) { setNotice(error instanceof Error ? error.message : t('portableRuntime.failed')); setUpdate({ phase: 'error', percent: 0 }) } }
    finally { if (mounted.current) setAction(null) }
  }

  function repair(): void {
    const portable = bridge?.portable
    if (!portable) return
    void perform('repair', async () => {
      setUpdate({ phase: 'idle', percent: 0 })
      const result = await portable.repair()
      if (!result.ok) { setDetails(result.details || ''); throw Error(result.error || t('portableRuntime.failed')) }
      if (mounted.current) { setStatus(await portable.status()); await probe() }
    })
  }

  function changeSource(source: PortableRuntimeSource): void {
    const portable = bridge?.portable
    if (!portable || source === (status.source ?? DEFAULT_PORTABLE_RUNTIME_SOURCE)) return
    void perform('source', async () => {
      const next = await portable.setSource(source).catch(error => {
        if (mounted.current) setDetails(error instanceof Error ? error.stack || error.message : String(error))
        throw Error(t('portableRuntime.sourceFailed'))
      })
      if (mounted.current) { setStatus(next); setTarget(null) }
    })
  }

  function changeChannel(next: 'stable' | 'latest'): void {
    if (channelBusy || next === channel) return
    requestGeneration.current++
    setChannel(next); setTarget(null); setNotice(''); setDetails(''); setUpdate({ phase: 'idle', percent: 0 })
    try { window.localStorage.setItem('oxlyc:hermes-update-channel', next) } catch { /* Keep the selection for this session. */ }
  }

  function checkUpdate(): void {
    if (!bridge || busy) return
    const generation = ++requestGeneration.current
    setAction('check'); setTarget(null); setNotice(''); setDetails(''); setUpdate({ phase: 'checking', percent: 8 })
    void bridge.checkUpdate(channel).then(next => {
      if (!mounted.current || requestGeneration.current !== generation) return
      if (next.error) throw Error(next.error)
      if (next.channel !== channel) throw Error(t('portableRuntime.checkFailed'))
      setTarget(next); setUpdate({ phase: next.available ? 'available' : 'up-to-date', percent: 100 })
      setNotice(next.available ? t(channel === 'stable' ? 'portableRuntime.stableAvailable' : 'portableRuntime.officialAvailable', { version: next.latestVersion })
        : t(channel === 'stable' ? 'portableRuntime.stableCurrent' : 'portableRuntime.officialCurrent'))
    }).catch(error => {
      if (!mounted.current || requestGeneration.current !== generation) return
      setNotice(error instanceof Error ? error.message : t('portableRuntime.checkFailed')); setUpdate({ phase: 'error', percent: 0 })
    }).finally(() => { if (mounted.current) setAction(null) })
  }

  function installUpdate(): void {
    if (!bridge || !target?.available || target.channel !== channel) return
    void perform('install', async () => {
      setUpdate({ phase: 'updating', percent: 5 })
      const result = await bridge.installUpdate(target)
      if (!result.ok) { setDetails(result.details || ''); throw Error(result.error || t('portableRuntime.failed')) }
      if (mounted.current) { setTarget(null); setUpdate({ phase: 'completed', percent: 100 }); setNotice(t(channel === 'stable' ? 'portableRuntime.stableCurrent' : 'portableRuntime.officialCurrent')); await probe() }
    })
  }

  const downloadPercent = status.total && status.bytes !== undefined ? Math.min(100, status.bytes / status.total * 100) : undefined
  const runtimePercent = ['downloading', 'verifying', 'starting'].includes(status.phase) ? status.percent : undefined
  const progress = status.phase === 'downloading' ? downloadPercent ?? runtimePercent ?? 0 : runtimePercent ?? update.percent
  const showPercent = runtimePercent !== undefined || downloadPercent !== undefined && status.phase === 'downloading' || ['checking', 'updating', 'completed'].includes(update.phase)
  const updateMessage = update.phase === 'checking' ? t('portableRuntime.checking')
    : update.phase === 'updating' ? update.message || t('settings.ai.runtime.update.updatingStatus', { percent: update.percent })
    : update.phase === 'completed' ? t('portableRuntime.current') : t('settings.ai.runtime.update.idle')
  const failed = status.phase === 'error' || update.phase === 'error'
  const issue = notice || (update.phase === 'error' ? update.message : undefined) || status.message
    || (status.phase !== 'ready' ? t(`portableRuntime.${status.phase}`) : failed ? t('settings.ai.runtime.update.failed') : updateMessage)
  const report = details || status.details || status.error
  const selectedTarget = target?.channel === channel ? target : null
  const installLabel = action === 'install' ? 'settings.ai.runtime.update.updating' : channel === 'stable'
    ? selectedTarget?.action === 'switch' ? 'portableRuntime.switchStable' : 'portableRuntime.downloadStable'
    : 'settings.ai.runtime.update.now'
  const displayRuntime: AgentRuntimeDisplay = {
    ...runtime, version: runtime.version || status.version,
    status: status.phase === 'ready' ? runtime.status : busy ? 'loading' : 'unconfigured',
    issues: status.phase === 'error' ? [] : runtime.issues,
  }

  return <>
    <AgentRuntimeSettingsCard runtime={displayRuntime} portablePhase={status.phase}
      statusText={status.phase !== 'ready' ? t(`portableRuntime.${status.phase}`) : undefined}
      actions={<>
        {status.phase === 'ready' && runtime.status !== 'ready' ? <AgentRuntimeSettingsButton disabled={busy || runtime.status === 'loading'} onClick={() => void probe()}>{t('settings.ai.runtime.retry')}</AgentRuntimeSettingsButton> : null}
        <AgentRuntimeSettingsButton disabled={busy} onClick={checkUpdate}>{t(action === 'check' ? 'settings.ai.runtime.update.checkingButton' : 'settings.ai.runtime.update.check')}</AgentRuntimeSettingsButton>
        {channel === 'latest' || selectedTarget?.available ? <AgentRuntimeSettingsButton primary disabled={busy || !selectedTarget?.available} onClick={installUpdate}>{t(installLabel)}</AgentRuntimeSettingsButton> : null}
      </>}>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2" data-runtime-download-controls>
        {channel === 'stable' ? <PortableRuntimeSourcePicker compact source={status.source} disabled={busy || !bridge?.portable} onChange={changeSource} />
          : <p className="text-micro text-oxlyc-ink-60" data-runtime-official-source>{t('portableRuntime.officialSource')}</p>}
      </div>
      <div className="mt-2 text-micro leading-relaxed text-oxlyc-ink-40">{t(channel === 'stable' ? 'portableRuntime.sourceHint' : 'portableRuntime.officialDownloadHint')}</div>
      <div className="mt-3 border-t border-oxlyc-line-soft pt-3">
        <AgentRuntimeUpdateChannel channel={channel} busy={channelBusy} onChange={changeChannel} hint={channel === 'stable' ? t('portableRuntime.stableChannelHint') : undefined} />
        <DesignProgress value={progress} size="md" color="blue" striped={busy} animated={busy} aria-label={t('settings.ai.runtime.update.progressLabel')} />
        <div className="mt-1.5 flex items-start justify-between gap-3">
          {failed ? <AgentRuntimeUpdateError message={issue} details={report} />
            : <div role="status" className="min-w-0 whitespace-pre-wrap break-words text-micro text-oxlyc-ink-40">{issue}</div>}
          {showPercent ? <span className="shrink-0 text-micro tabular-nums font-medium text-oxlyc-ink-60">{Math.round(progress)}%</span> : null}
        </div>
        {status.phase === 'downloading' && downloadPercent !== undefined ? <p className="mt-1 text-right text-micro tabular-nums text-oxlyc-ink-40">{t('portableRuntime.bytes', { done: ((status.bytes || 0) / 1024 ** 2).toFixed(1), total: ((status.total || 0) / 1024 ** 2).toFixed(1) })}</p> : null}
        <div className="mt-1 text-micro leading-relaxed text-oxlyc-ink-40">{t('portableRuntime.compatibilityHint')}</div>
        {!failed && <PortableRuntimeError details={report} />}
        {status.version ? <details className="mt-2 text-micro text-oxlyc-ink-60" data-runtime-maintenance>
          <summary className="cursor-pointer">{t('portableRuntime.maintenance')}</summary>
          <p className="mt-2 leading-relaxed text-oxlyc-ink-40">{t('portableRuntime.preparedHint')}</p>
          <AgentRuntimeSettingsButton className="mt-2" disabled={busy} onClick={repair}>{t('portableRuntime.repair')}</AgentRuntimeSettingsButton>
        </details> : null}
      </div>
    </AgentRuntimeSettingsCard>
  </>
}
