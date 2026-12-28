import React from 'react'
import { useTranslation } from 'react-i18next'
import { LibtvIcon } from './LibtvIcon'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LibtvMcpStatus } from '../../desktop/libtvMcpBridgeTypes'
import { FoldableModelCard } from './FoldableModelCard'

export function LibtvMcpCard({ onStatusChange, defaultExpanded = true }: { onStatusChange?: (status: LibtvMcpStatus) => void; defaultExpanded?: boolean } = {}): React.JSX.Element | null {
  const bridge = getDesktopBridge()?.libtvMcp
  const { t } = useTranslation()
  const [status, setStatus] = React.useState<LibtvMcpStatus | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [login, setLogin] = React.useState(false)
  const [error, setError] = React.useState('')
  const mounted = React.useRef(true)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const refresh = React.useCallback(async () => {
    if (!bridge) return
    const next = await bridge.status()
    if (mounted.current) { setStatus(next); onStatusChange?.(next) }
  }, [bridge, onStatusChange])
  React.useEffect(() => { void refresh().catch(() => { if (mounted.current) setError(t('onboardingProviders.libtvMcp.checkFailed')) }) }, [refresh, t])
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action() }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : String(e)) }
    finally {
      try { await refresh() } catch { if (mounted.current) setError(t('onboardingProviders.libtvMcp.checkFailed')) }
      if (mounted.current) { setBusy(false); setLogin(false) }
    }
  }
  if (!bridge) return null
  const key = 'onboardingProviders.libtvMcp.'
  const button = 'h-9 px-3 rounded-oxlyc-sm bg-oxlyc-ink-05 text-body-sm text-oxlyc-ink hover:bg-oxlyc-accent-soft disabled:opacity-50'
  const state = status?.connected ? 'connected' : status?.authorized ? (status.enabled ? 'checkFailed' : 'paused') : 'disconnected'
  return <FoldableModelCard glyph={<LibtvIcon size={28} />} glyphTone="soft" name={t(key + 'name')} subtitle={t(key + 'subtitle')}
    status={status?.connected ? 'ok' : 'todo'} statusLabel={t(key + state)} defaultExpanded={defaultExpanded}>
    <p className="text-caption text-oxlyc-ink-60">{t(key + 'hint')}</p>
    {status?.connected ? <p className="text-caption text-oxlyc-accent" role="status">{t(key + 'tools', { count: status.toolCount })}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy} className={button} onClick={() => { setLogin(true); void act(async () => {
        const result = await bridge.loginStart()
        if (!result.ok) throw new Error(result.message)
      }) }}>{t(key + (login ? 'authorizing' : status?.authorized ? 'reauthorize' : 'connect'))}</button>
      {login || status?.pending ? <button type="button" className={button} onClick={() => void bridge.cancelLogin().catch(() => setError(t(key + 'checkFailed')))}>{t(key + 'cancel')}</button> : null}
      {status?.authorized ? <>
        <button type="button" disabled={busy} className={button} onClick={() => void act(() => bridge.setEnabled(!status.enabled))}>{t(key + (status.enabled ? 'pause' : 'resume'))}</button>
        <button type="button" disabled={busy} className={button} onClick={() => void act(() => bridge.logout())}>{t(key + 'disconnect')}</button>
      </> : null}
      <button type="button" disabled={busy} className={button} onClick={() => void act(async () => undefined)}>{t(key + 'check')}</button>
    </div>
    {error || status?.message ? <p role="alert" className="text-caption text-oxlyc-danger">{error || status?.message}</p> : null}
    <p className="text-caption text-oxlyc-ink-40">{t(key + 'nextConversation')}</p>
  </FoldableModelCard>
}
