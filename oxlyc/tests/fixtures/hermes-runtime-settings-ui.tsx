// Actual settings components with in-memory IPC. No accounts, files or services.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/workbench/settings/modelConnections.css'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { zhSettings, enSettings } from '../../src/i18n/locales/settings'
import { zhPortableRuntime, enPortableRuntime } from '../../src/i18n/locales/portableRuntime'
import { AgentRuntimeSettings } from '../../src/workbench/settings/AgentRuntimeSettings'
import type { PortableRuntimeSource, PortableRuntimeStatus } from '../../electron/shared/portableRuntime'

const parameters = new URLSearchParams(location.search)
const language = parameters.get('language') === 'en' ? 'en' : 'zh-CN'
window.localStorage.setItem('oxlyc:hermes-update-channel', parameters.get('channel') === 'latest' ? 'latest' : 'stable')
await i18n.use(initReactI18next).init({ lng: language, interpolation: { escapeValue: false }, resources: {
  'zh-CN': { translation: { settings: zhSettings, portableRuntime: zhPortableRuntime } },
  en: { translation: { settings: enSettings, portableRuntime: enPortableRuntime } },
} })
const phase = (parameters.get('state') || 'ready') as PortableRuntimeStatus['phase']
let status: PortableRuntimeStatus = {
  enabled: parameters.get('mode') !== 'legacy', phase,
  distribution: parameters.get('distribution') === 'official' ? 'official' : 'portable',
  source: parameters.get('source') === 'github' ? 'github' : parameters.get('source') === 'cnb' ? 'cnb' : undefined,
  ...(phase === 'ready' || phase === 'error' ? { version: '0.22.5', releaseId: 'hermes-0.22.5-dopi.1-win-x64' } : {}),
  ...(phase === 'downloading' ? { bytes: 210_000_000, total: 602_899_943 } : {}),
  ...(phase === 'error' ? { error: 'DOWNLOAD_HTTP_ERROR', message: '下载未完成，请切换来源后重试。',
    details: 'DOWNLOAD_HTTP_ERROR: fixture-network-interrupted\nNo account or external service was used.' } : {}),
}
const subscribers = new Set<(value: PortableRuntimeStatus) => void>()
const updateSubscribers = new Set<(value: { phase: string; percent: number; message?: string }) => void>()
const calls = { probe: 0, source: [] as PortableRuntimeSource[], prepare: 0, repair: 0, check: 0, install: 0, redeem: 0, policy: 0,
  checkChannels: [] as Array<'stable' | 'latest'>, installChannels: [] as Array<'stable' | 'latest'> }
let completeCheck: (() => void) | undefined
const audit = {
  calls, failSource: false, available: parameters.get('available') === '1', paid: parameters.get('paid') !== '0',
  holdCheck: false, failInstall: false,
  resolveCheck() { completeCheck?.(); completeCheck = undefined },
  setStatus(patch: Partial<PortableRuntimeStatus>) { status = { ...status, ...patch }; subscribers.forEach(callback => callback({ ...status })) },
  emitUpdate(value: { phase: string; percent: number; message?: string }) { updateSubscribers.forEach(callback => callback(value)) },
}
Object.assign(window, {
  hermesRuntimeFixture: audit,
  oxlycDesktop: {
    agentRuntime: {
      probe: async () => {
        calls.probe++
        return { status: status.phase === 'ready' ? 'ready' : 'unconfigured', model: 'qoder-plus', version: status.version || '0.22.5', issues: [],
          features: { sessionContinuity: true, runSteer: true, toolProgressEvents: true, sessionChat: true, browserControl: true } }
      },
      portable: {
        status: async () => ({ ...status }),
        onStatus: (callback: (value: PortableRuntimeStatus) => void) => { subscribers.add(callback); return () => subscribers.delete(callback) },
        setSource: async (source: PortableRuntimeSource) => {
          calls.source.push(source)
          if (audit.failSource) throw Error('FIXTURE_SOURCE_WRITE_FAILED')
          if (['checking', 'downloading', 'verifying', 'starting'].includes(status.phase)) throw Error('RUNTIME_OPERATION_IN_PROGRESS')
          audit.setStatus({ source }); return { ...status }
        },
        prepare: async () => { calls.prepare++; audit.setStatus({ phase: 'ready', version: '0.22.5', error: undefined, message: undefined, details: undefined }); return { ok: true } },
        repair: async () => { calls.repair++; audit.setStatus({ phase: 'ready', error: undefined, message: undefined, details: undefined }); return { ok: true } },
      },
      checkUpdate: async (channel: 'stable' | 'latest') => {
        calls.check++; calls.checkChannels.push(channel)
        const distribution = channel === 'stable' ? 'portable' : 'official'
        const available = status.phase === 'missing' || status.distribution !== distribution || audit.available
        const target = { channel, distribution, available, action: status.phase === 'missing' ? 'install' : status.distribution !== distribution ? 'switch' : available ? 'update' : 'none',
          currentVersion: status.version || '', latestVersion: channel === 'stable' ? '0.22.5' : '0.22.6',
          currentSha: '1111111111111111111111111111111111111111', latestSha: '2222222222222222222222222222222222222222', source: channel === 'stable' ? status.source : 'github' }
        if (audit.holdCheck) await new Promise<void>(resolve => { completeCheck = resolve })
        return target
      },
      installUpdate: async (target: { channel: 'stable' | 'latest' }) => {
        calls.install++; calls.installChannels.push(target.channel)
        if (audit.failInstall) {
          audit.setStatus({ phase: 'error', message: '下载未完成，请重试。', details: 'FIXTURE_INSTALL_FAILED' })
          return { ok: false, error: '下载未完成，请重试。', details: 'FIXTURE_INSTALL_FAILED' }
        }
        const version = target.channel === 'stable' ? '0.22.5' : '0.22.6'
        audit.setStatus({ phase: 'ready', distribution: target.channel === 'stable' ? 'portable' : 'official', version, error: undefined, details: undefined, message: undefined })
        audit.emitUpdate({ phase: 'completed', percent: 100 })
        return { ok: true, version }
      },
      onUpdateEvent: (callback: (value: { phase: string; percent: number; message?: string }) => void) => {
        updateSubscribers.add(callback); return () => updateSubscribers.delete(callback)
      },
    },
  },
})

export function Fixture(): JSX.Element {
  return <MantineProvider forceColorScheme="light"><main className="workbench-shell bg-oxlyc-paper text-oxlyc-ink"
    style={{ width: '100%', maxWidth: 900, margin: '0 auto', padding: 24, boxSizing: 'border-box', minHeight: '100vh' }}>
    <AgentRuntimeSettings />
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
