import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconDownload, IconFolder, IconPlugConnected, IconRefresh, IconX } from '@tabler/icons-react'
import type { RuntimeInspection, RuntimeState } from '../../../../../electron/comfyui/runtimeContract'
import type { WorkflowBridge, WorkflowScope } from '../../../../../electron/comfyui/workflowContract'
import ComfyuiLocalSetup from './ComfyuiLocalSetup'
import ComfyuiDownloadSetup from './ComfyuiDownloadSetup'
import ComfyuiServiceSetup from './ComfyuiServiceSetup'
import ComfyuiWorkflowStorage from './ComfyuiWorkflowStorage'
import type { WorkflowServiceState } from '../../../../../electron/comfyui/workflowService'

const activePhases = new Set(['downloading', 'verifying', 'extracting', 'installing', 'starting'])
const tabs = [
  { id: 'local', get label() { return uiText('localEnvironment') }, icon: IconFolder },
  { id: 'download', get label() { return uiText('downloadAndInstall') }, icon: IconDownload },
  { id: 'service', get label() { return uiText('connectService') }, icon: IconPlugConnected },
] as const
type Tab = typeof tabs[number]['id']
const gb = (bytes: number) => (bytes / 1e9).toFixed(2) + ' GB'
const errorMessage = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

export default function ComfyuiSetupDialog({ bridge, scope, address, onUse, onClose, onImport, service, onStart }: {
  bridge: WorkflowBridge; address: string; onUse: (baseUrl: string) => Promise<void>; onClose: () => void;
  scope: WorkflowScope; onImport: () => Promise<void>;
  service?: WorkflowServiceState; onStart?: () => Promise<void>;
}) {
  useTranslation()
  const [inspection, setInspection] = useState<RuntimeInspection | null>(null)
  const [state, setState] = useState<RuntimeState | null>(null)
  const [tab, setTab] = useState<Tab>('local')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [scanning, setScanning] = useState(false)
  const mounted = useRef(true), initialized = useRef(false), useWhenReady = useRef(false)
  const dialog = useRef<HTMLDivElement>(null)
  const id = useId()
  const refresh = useCallback(async (rescan = false) => {
    const next = await bridge.runtime.inspect(address, rescan)
    if (!mounted.current) return
    setInspection(next); setState(next.state)
    if (!initialized.current) {
      setTab(next.localInstallation || next.existingInstallations.length ? 'local' : next.installed ? 'download' : next.services.length ? 'service' : 'local')
      initialized.current = true
    }
  }, [address, bridge])
  const scan = async () => {
    if (scanning) return
    setScanning(true); setError('')
    try { await refresh(true) } catch (reason) { if (mounted.current) setError(errorMessage(reason)) }
    finally { if (mounted.current) setScanning(false) }
  }
  useEffect(() => {
    mounted.current = true
    const before = document.activeElement as HTMLElement | null
    dialog.current?.focus()
    void refresh().catch(reason => { if (mounted.current) setError(errorMessage(reason)) })
    return () => { mounted.current = false; before?.focus() }
  }, [refresh])
  useEffect(() => {
    if (tab !== 'service' || busy || scanning) return
    const timer = setInterval(() => { void refresh().catch(() => {}) }, 5000)
    return () => clearInterval(timer)
  }, [tab, busy, scanning, refresh])
  const action = useCallback(async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await fn() } catch (reason) { if (mounted.current) setError(errorMessage(reason)) }
    finally { if (mounted.current) setBusy(false) }
  }, [busy])
  useEffect(() => {
    if (!state || !activePhases.has(state.phase)) return
    let polling = false
    const timer = setInterval(() => {
      if (polling) return
      polling = true
      void bridge.runtime.state().then(async next => {
        if (!mounted.current) return
        setState(next)
        if (next.phase === 'ready' && next.baseUrl && useWhenReady.current) {
          useWhenReady.current = false
          await action(() => onUse(next.baseUrl!))
        }
        if (!activePhases.has(next.phase)) await refresh()
      }).catch(reason => { if (mounted.current) setError(errorMessage(reason)) }).finally(() => { polling = false })
    }, 1000)
    return () => clearInterval(timer)
  }, [bridge, state, onUse, action, refresh])
  const active = Boolean(state && activePhases.has(state.phase))
  const disabled = busy || active
  const started = (next: RuntimeState) => { useWhenReady.current = true; setState(next) }
  return createPortal(<div className="comfyui-setup-backdrop" onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <div className="comfyui-setup" role="dialog" aria-modal="true" aria-label={uiText('comfyuiEnvironmentSettings')} tabIndex={-1} ref={dialog} onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') {
        const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary') || [])].filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0)
        const first = controls[0], last = controls[controls.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus() }
      }
    }}>
      <header className="comfyui-setup__header"><div><strong>{uiText('comfyuiEnvironment')}</strong><p>{uiText('chooseAnEnvironmentAndConnectWorkflows')}</p></div><div className="comfyui-setup__row">
        <button type="button" disabled={disabled || scanning} onClick={() => void scan()}><IconRefresh size={18} />{scanning ? uiText('scanningInBackground') : uiText('scanLocalEnvironments')}</button>
        <button className="comfyui-setup__icon-button" type="button" aria-label={uiText('closeEnvironmentSettings')} title={uiText('close')} onClick={onClose}><IconX size={19} /></button>
      </div></header>
      {scanning && <p role="status">{uiText('searchingForInstallationsInTheBackgroundYouCan')}</p>}
      {service && !service.online && <div className="comfyui-setup__offline" role="status"><span>{service.message}</span>
        {service.canStart && onStart && <button type="button" disabled={disabled} onClick={() => void action(onStart)}>{uiText('startCurrentService')}</button>}
      </div>}
      {!inspection && !error && <p className="comfyui-setup__loading" role="status">{uiText('loadingSavedEnvironments')}</p>}
      {inspection && <>
        <div className="comfyui-setup__tabs" role="tablist" aria-label={uiText('environmentSetup')}>
          {tabs.map(({ id: key, label, icon: Icon }, index) => <button type="button" role="tab" id={`${id}-${key}-tab`} aria-controls={`${id}-${key}-panel`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} key={key} onClick={() => setTab(key)} onKeyDown={event => {
            const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
            if (next < 0) return
            event.preventDefault(); setTab(tabs[next].id)
            document.getElementById(`${id}-${tabs[next].id}-tab`)?.focus()
          }}><Icon size={17} />{label}</button>)}
        </div>
        <div className="comfyui-setup__panels">
          <div role="tabpanel" id={`${id}-local-panel`} aria-labelledby={`${id}-local-tab`} hidden={tab !== 'local'}><ComfyuiLocalSetup runtime={bridge.runtime} inspection={inspection} disabled={disabled} action={action} started={started} refresh={refresh} /></div>
          <div role="tabpanel" id={`${id}-download-panel`} aria-labelledby={`${id}-download-tab`} hidden={tab !== 'download'}><ComfyuiDownloadSetup runtime={bridge.runtime} inspection={inspection} disabled={disabled} action={action} started={started} refresh={refresh} /></div>
          <div role="tabpanel" id={`${id}-service-panel`} aria-labelledby={`${id}-service-tab`} hidden={tab !== 'service'}><ComfyuiServiceSetup inspection={inspection} address={address} disabled={disabled} action={action} onUse={onUse} runtime={bridge.runtime} refresh={refresh} /></div>
        </div>
      </>}
      <ComfyuiWorkflowStorage bridge={bridge} scope={scope} disabled={disabled} action={action} onImport={onImport} />
      {state && state.phase !== 'idle' && state.phase !== 'ready' && <div className="comfyui-setup__progress" role="status"><div className="comfyui-setup__row"><p>{state.message}</p>
        {active && <button type="button" disabled={busy} onClick={() => void action(async () => { useWhenReady.current = false; setState(await bridge.runtime.cancel()) })}>{uiText('cancelInstallationStartup')}</button>}</div>
        {active && <progress max={state.total || undefined} value={state.total ? state.received || 0 : undefined} />}
        {state.total && <small>{gb(state.received || 0)} / {gb(state.total)}</small>}
        {state.logPath && ['failed', 'cancelled'].includes(state.phase) && <small className="comfyui-setup__path">{uiText('log')}{state.logPath}</small>}
      </div>}
      {error && <p className="comfyui-setup__error" role="alert">{error}</p>}
    </div>
  </div>, document.body)
}
