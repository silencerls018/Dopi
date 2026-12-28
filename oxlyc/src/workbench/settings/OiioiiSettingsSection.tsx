import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconLayoutBoard, IconPlus, IconRefresh } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { OiioiiCanvasState, OiioiiStatus, OiioiiSync } from '../../../electron/catalog/oiioiiContract'
import './libtvSettings.css'

export function OiioiiSettingsSection(): React.JSX.Element {
  const { t } = useTranslation(), api = getDesktopBridge()?.oiioii
  const projectId = useProjectCanvasStore(state => state.projectId)
  const [status, setStatus] = React.useState<OiioiiStatus | null>(null)
  const [canvases, setCanvases] = React.useState<OiioiiCanvasState | null>(null)
  const [synced, setSynced] = React.useState<OiioiiSync | null>(null)
  const [busy, setBusy] = React.useState(false), [message, setMessage] = React.useState(''), [error, setError] = React.useState('')
  const [creating, setCreating] = React.useState(false), [name, setName] = React.useState('')
  const epoch = React.useRef(0), lastSync = React.useRef({ scope: '', at: 0 }), locked = React.useRef(false)
  const invalidate = React.useCallback(() => { epoch.current++ }, [])
  const text = React.useCallback((key: string) => t(`settings.oiioii.${key}`), [t])
  const refresh = React.useCallback(async (force = false) => {
    if (!api || locked.current) return
    locked.current = true; setBusy(true); setError('')
    const generation = epoch.current
    try {
      const next = await api.status()
      if (epoch.current !== generation) return
      if (lastSync.current.scope !== next.scope) { setCanvases(null); setSynced(null) }
      setStatus(next); notifyModelOptionsRefresh()
      if (!next.loggedIn) { setCanvases(null); setSynced(null); if (next.message) setError(next.message); return }
      const needSync = force || lastSync.current.scope !== next.scope || Date.now() - lastSync.current.at > 300_000
      const results = await Promise.allSettled([needSync ? api.syncModels() : Promise.resolve(null), projectId ? api.canvases(projectId) : Promise.resolve(null)])
      if (epoch.current !== generation) return
      const [models, state] = results
      if (models.status === 'fulfilled' && models.value) { setSynced(models.value); lastSync.current = { scope: next.scope, at: Date.now() }; notifyModelOptionsRefresh() }
      if (state.status === 'fulfilled') setCanvases(state.value)
      const failed = results.find(result => result.status === 'rejected')
      if (failed?.status === 'rejected') setError(String(failed.reason instanceof Error ? failed.reason.message : failed.reason))
    } catch (e) { if (epoch.current === generation) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (epoch.current === generation) { locked.current = false; setBusy(false) } }
  }, [api, projectId])
  React.useEffect(() => {
    invalidate(); locked.current = false; setCanvases(null); setCreating(false); setMessage(''); void refresh()
    const focus = () => { if (document.visibilityState !== 'hidden') void refresh() }
    window.addEventListener('focus', focus)
    return () => { invalidate(); window.removeEventListener('focus', focus) }
  }, [refresh, invalidate])
  const run = async (action: () => Promise<void>, pending = '') => {
    if (locked.current) return
    const generation = epoch.current
    locked.current = true; setBusy(true); setMessage(pending); setError('')
    try { await action() }
    catch (e) { if (epoch.current === generation) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (epoch.current === generation) { locked.current = false; setBusy(false) } }
  }
  const login = () => run(async () => {
    if (!api) return
    const generation = epoch.current
    if (!status?.installed || status.needsUpdate) await api.install()
    if (epoch.current !== generation) return
    setMessage(text('loginPending')); await api.login()
    if (epoch.current !== generation) return
    locked.current = false; setMessage(''); await refresh(true)
  }, text(status?.installed ? 'loginPending' : 'installPending'))
  const logout = () => run(async () => {
    const generation = epoch.current
    await api!.logout(); notifyModelOptionsRefresh()
    if (epoch.current !== generation) return
    lastSync.current = { scope: '', at: 0 }; locked.current = false; await refresh()
  })
  const current = canvases?.current
  const mutate = (create: boolean, id?: string) => run(async () => {
    if (!api || !canvases) return
    const generation = epoch.current
    const input = { projectId, scope: canvases.scope, id, name: name.trim() }
    const next = create ? await api.createCanvas(input) : await api.selectCanvas(input)
    if (epoch.current !== generation) return
    setCanvases(next); setCreating(false); setName(''); setMessage(text(create ? 'created' : 'selected'))
  })
  return <section className="connection-libtv-panel libtv-settings" data-settings-section="oiioii">
    <div className="libtv-section-heading"><div><h2>{uiText('oiioii')}</h2><p>{text('hint')}</p></div>
      <button className="libtv-icon-button" aria-label={text('refresh')} disabled={busy || !api} onClick={() => void refresh()}><IconRefresh size={17} /></button></div>
    {!api ? <p role="alert" className="libtv-error">{text('noBridge')}</p> : null}
    <section className="libtv-connection-section"><h2>{text('account')}</h2><p>{text('accountHint')}</p>
      <div className="libtv-current-canvas"><div className="libtv-current-copy">
        <span className="libtv-eyebrow">{text(status?.state === 'unavailable' ? 'unavailable' : status?.loggedIn ? 'connected' : 'disconnected')}</span>
        <h3>{status?.loggedIn ? text(status.tier === 'free' ? 'free' : !status.tier || status.tier === 'unknown' ? 'connected' : 'member') : uiText('oiioii')}</h3>
        {status?.points !== undefined ? <p>{text('balance')} · {status.points}</p> : null}
        <p>{text('backend')} · {status?.backend ? new URL(status.backend).hostname : uiText('apiOiioiiAi')}</p>
      </div><div className="libtv-current-actions">
        {status?.loggedIn ? <><button className="libtv-button libtv-button-primary" disabled={busy} onClick={() => void refresh(true)}>{text('sync')}</button>
          <button className="libtv-button" disabled={busy} onClick={() => void logout()}>{text('logout')}</button></>
          : <button className="libtv-button libtv-button-primary" disabled={busy || !api} onClick={() => void login()}>{text(busy ? 'working' : status?.needsUpdate ? 'update' : status?.installed ? 'login' : 'install')}</button>}
      </div></div>
      {synced ? <p role="status" className="libtv-message">{t('settings.oiioii.synced', synced)}</p> : null}
      <p>{text('loginHint')}</p>
    </section>
    {status?.loggedIn ? <section className="libtv-canvas-section"><div className="libtv-section-heading"><div><h2>{text('canvasTitle')}</h2><p>{text('canvasHint')}</p></div></div>
      {!projectId ? <p className="libtv-empty-notice">{text('noProject')}</p> : <>
        <div className="libtv-current-canvas"><span className="libtv-canvas-glyph"><IconLayoutBoard size={26} /></span><div className="libtv-current-copy"><h3>{current?.name || text('noCanvas')}</h3><p>{text(canvases?.missing ? 'missing' : 'target')}</p></div>
          <button className="libtv-button" disabled={busy || !current || canvases?.missing} onClick={() => void run(async () => { await api!.openCanvas({ projectId, scope: canvases!.scope, id: current!.id }) })}><IconExternalLink size={16} />{text('open')}</button></div>
        <div className="libtv-canvas-picker"><label htmlFor="oiioii-canvas-choice">{text('choose')}</label>
          <select id="oiioii-canvas-choice" value={current?.id || ''} disabled={busy || !canvases} onChange={event => void mutate(false, event.target.value)}>
            <option value="" disabled>{text('placeholder')}</option>
            {canvases?.missing && current ? <option value={current.id} disabled>{current.name}</option> : null}
            {canvases?.canvases.map(canvas => <option key={canvas.id} value={canvas.id}>{canvas.name}</option>)}
          </select></div>
        {creating ? <form className="libtv-name-form" onSubmit={event => { event.preventDefault(); if (name.trim()) void mutate(true) }}>
          <label htmlFor="oiioii-canvas-name">{text('name')}</label><input id="oiioii-canvas-name" autoFocus maxLength={200} value={name} disabled={busy} placeholder={text('namePlaceholder')} onChange={event => setName(event.target.value)} />
          <div className="libtv-form-actions"><button type="button" className="libtv-button" disabled={busy} onClick={() => setCreating(false)}>{text('cancel')}</button><button type="submit" className="libtv-button libtv-button-primary" disabled={busy || !name.trim()}>{text('create')}</button></div>
        </form> : <button className="libtv-create-button" disabled={busy || !canvases} onClick={() => setCreating(true)}><IconPlus size={16} />{text('newCanvas')}</button>}
      </>}
    </section> : null}
    {message ? <p role="status" className="libtv-message">{message}</p> : null}
    {error ? <p role="alert" className="libtv-error">{error}</p> : null}
    <p className="libtv-empty-notice">{text('noGeneration')}</p>
  </section>
}
