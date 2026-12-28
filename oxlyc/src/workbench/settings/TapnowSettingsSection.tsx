import React from 'react'
import { IconExternalLink, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { translateUiSourceText } from '../../../electron/i18n/uiText'
import { notifyNativeMediaRefresh } from '../../config/modelCatalogCache'
import { getDesktopBridge } from '../../desktop/bridge'
import type { TapnowBridge, TapnowSite, TapnowStatus } from '../../desktop/tapnowBridgeTypes'
import './libtvSettings.css'

const sites: Record<TapnowSite, string> = { media: 'app.tapnow.media / app.tapnow.tv', ai: 'app.tapnow.ai' }
type Action = keyof TapnowBridge
type Command = ['login', TapnowSite] | [Exclude<Action, 'login'>]

export function TapnowSettingsSection({ active }: { active: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.tapnow
  const siteId = React.useId()
  const panel = React.useRef<HTMLElement>(null)
  const [status, setStatus] = React.useState<TapnowStatus | null>(null)
  const [choice, setChoice] = React.useState<TapnowSite>()
  const [disconnectTarget, setDisconnectTarget] = React.useState<TapnowStatus | null>(null)
  const [busy, setBusy] = React.useState<Action | null>(null)
  const [failed, setFailed] = React.useState(false)
  const request = React.useRef<{ action: Action } | null>(null)
  const awaitingCatalog = React.useRef(false)
  const run = React.useCallback(async (...[action, site]: Command) => {
    if (!api) return
    // Cancelling a browser sign-in supersedes its result, even if it resolves later.
    if (request.current && !(action === 'cancel' && ['login', 'status'].includes(request.current.action))) return
    const operation = { action }
    request.current = operation
    setDisconnectTarget(null)
    if (action === 'login') awaitingCatalog.current = true
    setBusy(action)
    setFailed(false)
    try {
      const next = action === 'login' ? await api.login(site) : await api[action]()
      if (request.current !== operation) return
      setStatus(next)
      if (next.connected) setChoice(next.site)
      // The user may have left Settings while the browser was open.
      const changed = action !== 'status' || awaitingCatalog.current
      awaitingCatalog.current = next.pending || !!next.syncing
      if (changed && !awaitingCatalog.current) notifyNativeMediaRefresh()
    } catch {
      // Only display safe server messages from TapnowStatus, never raw IPC exceptions.
      if (request.current === operation) setFailed(true)
    } finally {
      if (request.current === operation) {
        request.current = null
        setBusy(null)
      }
    }
  }, [api])

  React.useEffect(() => {
    if (!active) return
    void run('status')
    // On short windows the account grid can fill the whole visible settings area.
    const frame = requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [active, run])
  React.useEffect(() => {
    if (!active || !api || failed) return
    // The login IPC covers both browser authorization and model sync. Only the first is cancellable.
    const login = busy === 'login' && !status?.syncing ? request.current : null
    if (!login && (busy || !(status?.pending || status?.syncing))) return
    let reading = false
    const timer = window.setInterval(async () => {
      // Settings may have been reopened while a previous sign-in or refresh was still running.
      if (!login) return run('status')
      if (reading) return
      reading = true
      // The original login request reports any errors and the final status.
      const progress = await api.status().catch(() => null)
      if (request.current === login && progress?.syncing) setStatus(progress)
      reading = false
    }, 1500)
    return () => window.clearInterval(timer)
  }, [active, api, status?.pending, status?.syncing, busy, failed, run])

  const syncing = !failed && (status?.syncing || busy === 'refresh')
  const pending = (busy === 'login' && !syncing) || busy === 'cancel' || status?.pending
  const connected = status?.connected
  const confirming = connected && disconnectTarget === status
  const site = (connected || status?.pending ? status.site : choice ?? status?.site) ?? 'media'
  const state = !api || failed ? 'unavailable' : pending ? 'pending' : syncing ? 'syncing'
    : !status ? 'checking' : connected ? 'connected' : 'disconnected'
  const error = !api ? t('settings.tapnow.noBridge') : failed ? t('settings.tapnow.failed') : !busy && status?.error

  return <section ref={panel} className="libtv-settings" data-settings-section="tapnow">
    <div className="libtv-connection-section">
      <div className="canvas-agent-connection-heading">
        <h2>{t('settings.tapnow.title')}</h2>
        <span role="status" className="canvas-agent-status" data-state={error ? 'error' : state === 'connected' ? 'ready' : state}>
          {t(`settings.tapnow.${state}`)}
        </span>
      </div>
      {!confirming && (error ? <div role="alert" className="libtv-error">{error}</div>
        : !busy && !syncing && status?.message ? <div role="status" className="libtv-message">{translateUiSourceText(status.message)}</div> : null)}
      {api && (pending || !connected) ? <p>{t(pending ? 'settings.tapnow.pendingHint' : 'settings.tapnow.signInHint')}</p> : null}
      {api ? <div className="libtv-current-canvas">
        <div className="libtv-current-copy">
          {confirming ? <p role="alert">{t('settings.tapnow.disconnectHint')}</p> : connected || pending ? <>
            <p>{sites[site]}</p>
            {connected && status.balance ? <h3>{t('settings.tapnow.balance', { value: status.balance })}</h3> : null}
            {connected && !syncing && status.modelCount !== undefined ? <p>{status.modelCount
              ? t('settings.tapnow.models', { count: status.modelCount })
              : !error && t('settings.tapnow.noModels')}</p> : null}
          </> : <div className="libtv-canvas-picker">
            <label htmlFor={siteId}>{t('settings.tapnow.site')}</label>
            <select id={siteId} disabled={!!busy || !status} value={site}
              onChange={event => setChoice(event.target.value === 'ai' ? 'ai' : 'media')}>
              {Object.entries(sites).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>}
        </div>
        <div className="libtv-current-actions flex-wrap">
          {pending ? <button type="button" className="libtv-button" disabled={busy === 'cancel'} onClick={() => void run('cancel')}>
            {t(busy === 'cancel' ? 'settings.tapnow.cancelling' : 'settings.tapnow.cancel')}
          </button> : confirming ? <>
            <button type="button" className="libtv-button" onClick={() => setDisconnectTarget(null)}>{t('settings.tapnow.stayConnected')}</button>
            <button type="button" className="libtv-button" onClick={() => void run('disconnect')}>{t('settings.tapnow.confirmDisconnect')}</button>
          </> : connected ? <>
            <button type="button" className="libtv-button libtv-button-primary" disabled={!!busy || syncing} onClick={() => void run('refresh')}>
              <IconRefresh size={16} aria-hidden />{t(syncing ? 'settings.tapnow.refreshing' : 'settings.tapnow.refresh')}
            </button>
            <button type="button" className="libtv-button" disabled={!!busy || syncing} onClick={() => setDisconnectTarget(status)}>
              {t(busy === 'disconnect' ? 'settings.tapnow.disconnecting' : 'settings.tapnow.disconnect')}
            </button>
          </> : failed ? <button type="button" className="libtv-button" onClick={() => void run('status')}>{t('settings.tapnow.retry')}</button>
          : <button type="button" className="libtv-button libtv-button-primary" disabled={!!busy || !status} onClick={() => void run('login', site)}>
            <IconExternalLink size={16} aria-hidden />{t('settings.tapnow.signIn')}
          </button>}
        </div>
      </div> : null}
      {syncing ? <p>{t('settings.tapnow.syncingHint')}</p> : null}
      {api ? <p>{t('settings.tapnow.usage')}</p> : null}
    </div>
  </section>
}
