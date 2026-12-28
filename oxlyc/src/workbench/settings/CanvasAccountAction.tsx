import React from 'react'
import { IconArrowUpRight, IconLogout, IconSwitchHorizontal, IconUser } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { isCanvasLogoutClient } from '../../../electron/shared/canvasClientSetup'
import { NATIVE_CANVAS_AGENT_NAMES, type CanvasAccountInfo, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { getDesktopBridge } from '../../desktop/bridge'
import type { CanvasClientSetup } from './useCanvasClientSetup'
import './canvasAccountAction.css'

const keys = 'settings.connections.canvasAgents.'
const account = keys + 'account.'
type Action = 'switch' | 'logout'

/** Only inspect the active, verified client. Never probe every entry in the picker. */
export function CanvasAccountAction({ agent, setup, signedIn, checking, busy, picker = false }: {
  agent: NativeCanvasAgent; setup: CanvasClientSetup; signedIn: boolean; checking?: boolean; busy?: boolean; picker?: boolean
}) {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.nativeCanvas
  const name = NATIVE_CANVAS_AGENT_NAMES[agent]
  const state = isCanvasLogoutClient(agent) ? setup.clients[agent] : undefined
  const [info, setInfo] = React.useState<CanvasAccountInfo>()
  const [action, setAction] = React.useState<Action>()
  const [region, setRegion] = React.useState<'cn' | 'global'>('cn')
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState<'signedOut' | 'authorize'>()
  const changing = !!(state?.signingIn || state?.signingOut)
  const revision = state?.changed?.revision
  const disabled = pending || busy || checking || changing || !!state?.progress
  const hasLabel = agent === 'codex' || agent === 'trae' || agent === 'qoder' || agent === 'workbuddy'
  const inspect = !picker || !!action || (hasLabel && !busy)
  const cancelButton = React.useRef<HTMLButtonElement>(null)
  const restore = React.useRef<Action>(undefined)
  const root = React.useRef<HTMLDivElement>(null)
  const description = React.useId()
  // A client can publish a new account in one update without an intermediate signed-out frame.
  React.useLayoutEffect(() => { setInfo(undefined) }, [agent, revision, signedIn, changing, checking])
  React.useEffect(() => {
    let alive = true
    if (!signedIn || changing || checking || !inspect) return
    if (!api?.accountInfo) return
    const read = () => {
      void api.accountInfo?.(agent).then(value => {
        if (alive) setInfo(value)
      }).catch(() => { if (alive) setInfo({ canLogout: false }) })
    }
    // An immediate selection closes the menu. Avoid starting a metadata client for the outgoing assistant.
    const timer = picker && hasLabel ? window.setTimeout(read, 180) : undefined
    if (timer === undefined) read()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [api, agent, signedIn, changing, checking, revision, inspect, picker, hasLabel])
  React.useEffect(() => {
    // An automatic model check can finish after a failed hand-off. Keep that
    // error visible until the user retries or starts another sign-in.
    if (state?.signingIn) setError('')
    if (signedIn && !checking && !changing && !pending) setNotice(undefined)
  }, [signedIn, checking, changing, pending, state?.signingIn])
  React.useLayoutEffect(() => { setAction(undefined) }, [agent, revision, signedIn, disabled])
  React.useLayoutEffect(() => {
    if (action) cancelButton.current?.focus()
    else if (restore.current) {
      root.current?.querySelector<HTMLButtonElement>('[data-account-action="' + restore.current + '"]')?.focus()
      restore.current = undefined
    }
  }, [action])
  if (!api?.accountInfo || (!signedIn && !pending && !notice && !error && !state?.signingOut)) return null
  const cancel = () => { restore.current = action; setAction(undefined) }
  const targetRegion = action === 'switch' && agent === 'minimax' ? region : undefined
  const run = async () => {
    if (disabled || !signedIn || !info?.canLogout || !action || !api.logout || !isCanvasLogoutClient(agent)) return
    setPending(true)
    setAction(undefined)
    setError('')
    setNotice(undefined)
    try {
      const result = await api.logout(agent, action, targetRegion)
      if (result.cancelled) return
      if (result.signedOut) setNotice(action === 'switch' && result.ok ? 'authorize' : 'signedOut')
      if (!result.ok) setError(result.error || t(account + 'failed'))
    } catch { setError(t(account + 'failed')) }
    finally { setPending(false) }
  }
  const openDoubao = async () => {
    if (disabled || agent !== 'doubao') return
    setPending(true)
    setError('')
    try {
      const result = await api.openDoubaoAccountSwitcher()
      if (!result.ok) setError(result.error || t(account + 'openFailed'))
    } catch { setError(t(account + 'openFailed')) }
    finally { setPending(false) }
  }
  const direct = !!api.logout && isCanvasLogoutClient(agent) && (info ? info.canLogout : picker)
  const manual = t(account + (agent === 'qoder' ? 'qoder' : 'manual'), { name })
  const label = info?.label
  const doubao = agent === 'doubao' && typeof api.openDoubaoAccountSwitcher === 'function'
  const subtitle = picker && doubao ? t(account + 'doubaoHint') : t(account + (agent === 'zcode' ? 'connected' : 'signedIn'))
  return <div data-canvas-account={agent} className="canvas-account" ref={root}
    data-settings-inline-edit={action ? '' : undefined} onKeyDown={event => {
      if (action && event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); cancel() }
    }}>
    {state?.signingOut ? <span role="status">{t(account + 'signingOut')}</span>
      : pending && state?.signingIn ? <span role="status">{t(keys + 'signingIn')}</span>
      : signedIn && !changing && (action ? <div className="canvas-account__review" role="group" aria-label={t(account + action)}>
        <div className="canvas-account__title">
          {action === 'switch' ? <IconSwitchHorizontal size={16} aria-hidden="true" /> : <IconLogout size={16} aria-hidden="true" />}
          <strong>{t(account + (action === 'switch' ? 'switchTitle' : 'logoutTitle'), { name })}</strong>
          {info?.label && <span>{info.label}</span>}
        </div>
        <p id={description} aria-live="polite">{!info ? t(account + 'reading') : !info.canLogout ? manual
          : t(account + (action === 'switch' ? 'switchDetail' : 'logoutDetail'))}</p>
        <div className="canvas-account__actions">
          {targetRegion && info?.canLogout && <select aria-label={t(keys + 'region')} disabled={disabled} value={region}
            onChange={event => setRegion(event.target.value === 'global' ? 'global' : 'cn')}>
            <option value="cn">{t(keys + 'cn')}</option><option value="global">{t(keys + 'global')}</option>
          </select>}
          <button ref={cancelButton} type="button" onClick={cancel}>{t(account + 'cancel')}</button>
          {info?.canLogout && <button type="button" data-account-confirm={action} data-account-agent={agent}
            data-account-region={targetRegion} disabled={disabled} aria-describedby={description}
            onClick={event => { if (event.detail < 2) void run() }}>
            {t(account + (action === 'switch' ? 'confirmSwitch' : 'confirmLogout'))}
          </button>}
        </div>
      </div> : <>
        <div className="canvas-account__row">
          <div className="canvas-account__identity" aria-live="polite">
            <div className="canvas-account__avatar"><IconUser size={18} stroke={1.7} aria-hidden="true" /></div>
            <div className="canvas-account__summary">
              <strong title={label}>{label || (picker ? name : t(account + 'current'))}</strong>
              <span>{label ? name + ' · ' : ''}{!picker && !info ? t(account + 'reading') : subtitle}</span>
            </div>
          </div>
          {direct ? <div className="canvas-account__actions">
            {(['switch', 'logout'] as const).map(next => <button key={next} type="button" data-account-action={next}
              disabled={disabled} onClick={() => { setError(''); setAction(next) }}>
              {next === 'switch' ? <IconSwitchHorizontal size={16} aria-hidden="true" /> : <IconLogout size={16} aria-hidden="true" />}
              {t(account + next)}
            </button>)}
          </div> : doubao && <div className="canvas-account__actions">
            <button type="button" disabled={disabled} onClick={() => void openDoubao()}>{t(account + 'openDoubao')}<IconArrowUpRight size={15} aria-hidden="true" /></button>
          </div>}
        </div>
        {busy && direct && <p>{t(account + 'waiting')}</p>}
        {!direct && (picker || info) && !(picker && doubao) && <p>{manual}</p>}
      </>)}
    {notice && !signedIn && !changing && <span role="status">{t(account + notice)}</span>}
    {error && <p role="alert" className="text-workbench-danger">{error}</p>}
  </div>
}
