import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconPencil, IconPlus, IconRefresh, IconLayoutBoard } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LibtvCanvasState } from '../../desktop/libtvCanvasBridgeTypes'
import { LibtvCard } from '../../ui/onboarding/LibtvCard'
import { LibtvMcpCard } from '../../ui/onboarding/LibtvMcpCard'
import type { LibtvConnection } from './useLibtvConnection'
import './libtvSettings.css'

export function LibtvSettingsSection({ connection }: { connection: LibtvConnection }): React.JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.libtv?.canvases
  const [state, setState] = React.useState<LibtvCanvasState | null>(null)
  const [pendingCanvas, setPendingCanvas] = React.useState('')
  const [editing, setEditing] = React.useState<'create' | 'rename' | null>(null)
  const [name, setName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [message, setMessage] = React.useState('')
  const alive = React.useRef(false)
  const revision = React.useRef(0)
  const running = React.useRef(false)
  const invalidate = React.useCallback(() => { revision.current++ }, [])
  const canManage = Boolean(connection.cli?.loggedIn && !connection.cli.needsUpdate)
  const apply = React.useCallback((next: LibtvCanvasState) => { setState(next) }, [])
  const refresh = React.useCallback(async () => {
    if (!api || !canManage) { setLoading(false); return }
    const request = ++revision.current
    setLoading(true); setError('')
    try { const next = await api.list(); if (alive.current && request === revision.current) apply(next) }
    catch (e) { if (alive.current && request === revision.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (alive.current && request === revision.current) setLoading(false) }
  }, [api, canManage, apply])
  React.useEffect(() => {
    alive.current = true; running.current = false
    setState(null); setEditing(null); setBusy(false); setPendingCanvas(''); setMessage(''); setError('')
    void refresh()
    return () => { alive.current = false; invalidate() }
  }, [refresh, connection.cli?.account, invalidate])
  const run = async (action: () => Promise<LibtvCanvasState | void>, success: string, canvas = '') => {
    if (running.current) return
    running.current = true
    setPendingCanvas(canvas)
    setBusy(true); setError(''); setMessage('')
    const request = ++revision.current
    try {
      const next = await action()
      if (!alive.current || request !== revision.current) return
      if (next) apply(next)
      setEditing(null); setMessage(success)
    } catch (e) { if (alive.current && request === revision.current) setError(e instanceof Error ? e.message : String(e)) }
    finally {
      if (alive.current && request === revision.current) {
        running.current = false; setBusy(false); setPendingCanvas('')
      }
    }
  }
  const locked = busy || loading || !api || !state
  const current = state?.current
  const validCurrent = Boolean(current && !state?.missing)
  return <div className="libtv-settings" data-settings-section="libtv">
    {canManage ? <section className="libtv-canvas-section" aria-labelledby="libtv-canvas-title">
      <div className="libtv-section-heading"><div><h2 id="libtv-canvas-title">{t('settings.libtv.canvasTitle')}</h2><p>{t('settings.libtv.canvasHint')}</p></div>
        <button type="button" className="libtv-icon-button" aria-label={t('settings.libtv.refresh')} disabled={busy || loading} onClick={() => void refresh()}><IconRefresh size={17} aria-hidden /></button>
      </div>
      <div className="libtv-current-canvas">
        <span className="libtv-canvas-glyph"><IconLayoutBoard size={27} stroke={1.3} aria-hidden /></span>
        <div className="libtv-current-copy"><span className="libtv-eyebrow">{t('settings.libtv.current')}</span><h3>{current?.name || t(loading ? 'settings.libtv.loading' : 'settings.libtv.noCanvas')}</h3>
          <p>{t(state?.missing ? 'settings.libtv.missing' : current ? 'settings.libtv.generationTarget' : 'settings.libtv.emptyHint')}</p></div>
        <div className="libtv-current-actions"><button type="button" className="libtv-icon-button" aria-label={t('settings.libtv.rename')} disabled={locked || !validCurrent} onClick={() => { setEditing('rename'); setName(current?.name ?? ''); setMessage('') }}><IconPencil size={16} aria-hidden /></button>
          <button type="button" className="libtv-button libtv-button-primary" disabled={locked || !validCurrent} onClick={() => void run(() => api!.open({ scope: state!.scope, uuid: current!.uuid }), t('settings.libtv.opened'))}><IconExternalLink size={16} aria-hidden />{t('settings.libtv.open')}</button></div>
      </div>
      {!api ? <p role="alert" className="libtv-error">{t('settings.libtv.restart')}</p> : null}
      <div className="libtv-canvas-picker"><label htmlFor="libtv-canvas-choice">{t('settings.libtv.choose')}</label>
        <select id="libtv-canvas-choice" value={pendingCanvas || current?.uuid || ''} disabled={locked} aria-busy={Boolean(pendingCanvas)} onChange={event => {
          const uuid = event.target.value
          if (locked || !uuid || uuid === current?.uuid) return
          void run(() => api!.select({ scope: state!.scope, uuid }), t('settings.libtv.selected'), uuid)
        }}>
          <option value="" disabled>{t('settings.libtv.choosePlaceholder')}</option>
          {state?.missing && current ? <option value={current.uuid} disabled>{current.name} · {t('settings.libtv.unavailable')}</option> : null}
          {state?.canvases.map(canvas => <option key={canvas.uuid} value={canvas.uuid}>{canvas.name}</option>)}
        </select>
        {pendingCanvas ? <p role="status" className="libtv-message">{t('settings.libtv.switching')}</p> : null}
      </div>
      {editing ? <form className="libtv-name-form" onSubmit={event => { event.preventDefault(); if (locked || !name.trim()) return; void run(() => api![editing]({ scope: state!.scope, uuid: current?.uuid, name: name.trim() }), t(`settings.libtv.${editing === 'create' ? 'created' : 'renamed'}`)) }}>
        <label htmlFor="libtv-canvas-name">{t(`settings.libtv.${editing === 'create' ? 'newName' : 'rename'}`)}</label>
        <input autoFocus id="libtv-canvas-name" value={name} maxLength={200} disabled={busy} placeholder={t('settings.libtv.namePlaceholder')} onChange={event => setName(event.target.value)} />
        <div className="libtv-form-actions"><span>{t(editing === 'create' ? 'settings.libtv.createHint' : 'settings.libtv.renameHint')}</span><button type="button" className="libtv-button" disabled={busy} onClick={() => setEditing(null)}>{t('settings.libtv.cancel')}</button><button type="submit" className="libtv-button libtv-button-primary" disabled={locked || !name.trim()}>{t(busy ? 'settings.libtv.saving' : editing === 'create' ? 'settings.libtv.create' : 'settings.libtv.save')}</button></div>
      </form> : <button type="button" className="libtv-create-button" disabled={locked} onClick={() => { setEditing('create'); setName(''); setMessage('') }}><IconPlus size={16} aria-hidden />{t('settings.libtv.newCanvas')}</button>}
      {error ? <p role="alert" className="libtv-error">{error}</p> : null}
      {message ? <p role="status" className="libtv-message">{message}</p> : null}
    </section> : <p className="libtv-empty-notice">{t(connection.loading ? 'settings.libtv.loading' : 'settings.libtv.cliRequired')}</p>}
    <section className="libtv-connection-section" aria-labelledby="libtv-account-title"><h2 id="libtv-account-title">{t('settings.libtv.connections')}</h2><p>{t('settings.libtv.connectionsHint')}</p>
      <div className="libtv-connection-cards"><LibtvCard key={connection.cli?.loggedIn ? 'connected' : 'disconnected'} status={connection.cli} onChanged={() => void connection.refresh()} defaultExpanded={!connection.cli?.loggedIn} /><LibtvMcpCard onStatusChange={connection.setMcp} defaultExpanded={false} /></div>
    </section>
  </div>
}
