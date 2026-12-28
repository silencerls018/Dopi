import { PortableAgentRuntimeSettings } from './PortableAgentRuntimeSettings'
import type { PortableRuntimeStatus } from '../../../electron/shared/portableRuntime'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignProgress } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { AgentRuntimeUpdateError } from './AgentRuntimeUpdateError'
import { AgentRuntimeSettingsCard, AgentRuntimeSettingsButton, AgentRuntimeUpdateChannel, type AgentRuntimeDisplay } from './AgentRuntimeSettingsCard'

type RuntimeUpdateChannel = 'stable' | 'latest'
type RuntimeUpdateTarget = { channel: RuntimeUpdateChannel; available: boolean; currentVersion: string; latestVersion: string; currentSha: string; latestSha: string; source: 'git' | 'github' | 'cnb' | 'pypi'; behindCount?: number; error?: string; desktopVersion?: string; desktopUpdateRequired?: boolean }
type RuntimeUpdateState = { phase: 'idle' | 'checking' | 'available' | 'up-to-date' | 'updating' | 'completed' | 'error'; percent: number; message?: string; details?: string }

const HERMES_UPDATE_CHANNEL_KEY = 'oxlyc:hermes-update-channel'

function initialHermesUpdateChannel(): RuntimeUpdateChannel {
  try {
    return window.localStorage.getItem(HERMES_UPDATE_CHANNEL_KEY) === 'latest' ? 'latest' : 'stable'
  } catch {
    return 'stable'
  }
}

export function AgentRuntimeSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const [status, setStatus] = React.useState<PortableRuntimeStatus | null>(null)
  React.useEffect(() => {
    let disposed = false
    const portable = getDesktopBridge()?.agentRuntime?.portable
    if (!portable) { setStatus({ enabled: false, phase: 'missing' }); return }
    void portable.status().then(value => { if (!disposed) setStatus(value) }).catch(() => {
      if (!disposed) setStatus({ enabled: true, phase: 'error', error: 'RUNTIME_STATUS_UNAVAILABLE' })
    })
    return () => { disposed = true }
  }, [])
  if (!status) return <p className="mb-6 text-caption text-oxlyc-ink-60" role="status">{t('portableRuntime.checking')}</p>
  return status.enabled ? <PortableAgentRuntimeSettings initial={status} /> : <LegacyAgentRuntimeSettings />
}

function LegacyAgentRuntimeSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const [updateChannel, setUpdateChannel] = React.useState<RuntimeUpdateChannel>(initialHermesUpdateChannel)
  const [updateTarget, setUpdateTarget] = React.useState<RuntimeUpdateTarget | null>(null)
  const [runtimeUpdate, setRuntimeUpdate] = React.useState<RuntimeUpdateState>({ phase: 'idle', percent: 0 })
  const [runtime, setRuntime] = React.useState<AgentRuntimeDisplay>({ status: 'loading', issues: [] })

  const probeRuntime = React.useCallback(() => {
    const probe = getDesktopBridge()?.agentRuntime?.probe
    if (!probe) {
      setRuntime({ status: 'unavailable', issues: [] })
      return
    }
    setRuntime((current) => ({ ...current, status: 'loading' }))
    void probe()
      .then((result) => setRuntime(result))
      .catch(() => setRuntime({ status: 'unavailable', issues: [] }))
  }, [])

  React.useEffect(() => probeRuntime(), [probeRuntime])

  React.useEffect(() => {
    return getDesktopBridge()?.agentRuntime?.onUpdateEvent?.((event) => {
      setRuntimeUpdate({
        phase: event.phase as RuntimeUpdateState['phase'],
        percent: event.percent,
        message: event.message,
      })
      if (event.phase === 'completed') probeRuntime()
    })
  }, [probeRuntime])

  const checkRuntimeUpdate = React.useCallback(() => {
    const check = getDesktopBridge()?.agentRuntime?.checkUpdate
    if (!check) {
      setRuntimeUpdate({ phase: 'error', percent: 0, message: t('settings.ai.runtime.update.unsupported') })
      return
    }
    setRuntimeUpdate({ phase: 'checking', percent: 8 })
    void check(updateChannel).then((target) => {
      if (target.error) {
        setRuntimeUpdate({ phase: 'error', percent: 0, message: target.error })
        return
      }
      setUpdateTarget(target)
      setRuntimeUpdate({ phase: target.available ? 'available' : 'up-to-date', percent: 100 })
    }).catch((caught: unknown) => {
      setRuntimeUpdate({ phase: 'error', percent: 0, message: caught instanceof Error ? caught.message : t('settings.ai.runtime.update.failed') })
    })
  }, [t, updateChannel])

  const changeUpdateChannel = React.useCallback((channel: RuntimeUpdateChannel) => {
    setUpdateChannel(channel)
    setUpdateTarget(null)
    setRuntimeUpdate({ phase: 'idle', percent: 0 })
    try { window.localStorage.setItem(HERMES_UPDATE_CHANNEL_KEY, channel) } catch { /* preference remains session-only */ }
  }, [])

  const installRuntimeUpdate = React.useCallback(() => {
    const install = getDesktopBridge()?.agentRuntime?.installUpdate
    if (!install || !updateTarget?.available) return
    setRuntimeUpdate({ phase: 'updating', percent: 5 })
    void install(updateTarget).then((result) => {
      if (result.ok) {
        setUpdateTarget((current) => current ? { ...current, available: false, currentSha: current.latestSha, currentVersion: current.latestVersion } : current)
        setRuntimeUpdate({ phase: 'completed', percent: 100 })
        probeRuntime()
      } else {
        setRuntimeUpdate({ phase: 'error', percent: 0, message: result.error || t('settings.ai.runtime.update.failed'), details: result.details })
      }
    }).catch((caught: unknown) => {
      setRuntimeUpdate({ phase: 'error', percent: 0, message: caught instanceof Error ? caught.message : t('settings.ai.runtime.update.failed') })
    })
  }, [probeRuntime, t, updateTarget])

  const updateBusy = runtimeUpdate.phase === 'checking' || runtimeUpdate.phase === 'updating'
  const showUpdatePercent = updateBusy || runtimeUpdate.phase === 'completed'
  const updateStatus = runtimeUpdate.phase === 'checking'
    ? t('settings.ai.runtime.update.checking')
    : runtimeUpdate.phase === 'up-to-date'
      ? t(updateChannel === 'latest' ? 'settings.ai.runtime.update.currentLatest' : 'settings.ai.runtime.update.currentStable')
      : runtimeUpdate.phase === 'available'
        ? updateTarget?.desktopUpdateRequired && updateTarget.currentSha === updateTarget.latestSha
          ? t('settings.ai.runtime.update.availableDesktop', { version: updateTarget.latestVersion })
          : updateTarget?.source === 'git' && updateTarget.behindCount
          ? t('settings.ai.runtime.update.availableCommits', { version: updateTarget.latestVersion, count: updateTarget.behindCount })
          : t('settings.ai.runtime.update.availableRevision', {
              version: updateTarget?.latestVersion ?? '',
              sha: updateTarget?.latestSha.slice(0, 9) ?? '',
            })
        : runtimeUpdate.phase === 'updating'
          ? runtimeUpdate.message || t('settings.ai.runtime.update.updatingStatus', { percent: runtimeUpdate.percent })
          : runtimeUpdate.phase === 'completed'
            ? t('settings.ai.runtime.update.completed')
            : runtimeUpdate.phase === 'error'
              ? runtimeUpdate.message || t('settings.ai.runtime.update.failed')
              : t('settings.ai.runtime.update.idle')
  return (
      <AgentRuntimeSettingsCard runtime={runtime} actions={<>
              {runtime.status !== 'ready' ? (
                <AgentRuntimeSettingsButton
                  onClick={probeRuntime}
                  disabled={runtime.status === 'loading'}
                >
                  {t('settings.ai.runtime.retry')}
                </AgentRuntimeSettingsButton>
              ) : null}
              <AgentRuntimeSettingsButton
                onClick={checkRuntimeUpdate}
                disabled={updateBusy}
              >
                {runtimeUpdate.phase === 'checking' ? t('settings.ai.runtime.update.checkingButton') : t('settings.ai.runtime.update.check')}
              </AgentRuntimeSettingsButton>
              <AgentRuntimeSettingsButton primary
                onClick={installRuntimeUpdate}
                disabled={updateBusy || !updateTarget?.available}
              >
                {runtimeUpdate.phase === 'updating' ? t('settings.ai.runtime.update.updating') : t('settings.ai.runtime.update.now')}
              </AgentRuntimeSettingsButton>
          </>}>
          <div className="mt-3 border-t border-oxlyc-line-soft pt-3">
            <AgentRuntimeUpdateChannel channel={updateChannel} busy={updateBusy} onChange={changeUpdateChannel} />
            <DesignProgress
              value={runtimeUpdate.percent}
              size="md"
              color="blue"
              striped={updateBusy}
              animated={updateBusy}
              aria-label={t('settings.ai.runtime.update.progressLabel')}
            />
            <div className="mt-1.5 flex items-start justify-between gap-3">
              {runtimeUpdate.phase === 'error'
                ? <AgentRuntimeUpdateError message={updateStatus} details={runtimeUpdate.details} />
                : <div role="status" className="min-w-0 whitespace-pre-wrap break-words text-micro text-oxlyc-ink-40">{updateStatus}</div>}
              {showUpdatePercent ? (
                <span className="shrink-0 text-micro tabular-nums font-medium text-oxlyc-ink-60">
                  {Math.round(runtimeUpdate.percent)}%
                </span>
              ) : null}
            </div>
            <div className="mt-1 text-micro leading-relaxed text-oxlyc-ink-40">
              {t('settings.ai.runtime.update.compatibilityHint')}
            </div>
          </div>
      </AgentRuntimeSettingsCard>

  )
}
