import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconRefresh, IconPlus } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { MEDIA_CLI_NAMES, type MediaCliProvider, type MediaCliState, type MediaCliStatus } from '../../../electron/catalog/mediaCliContract'
import { useSettingsModelSync } from './useSettingsModelSync'
import './libtvSettings.css'

export function MediaCliSettingsSection({ provider, active = true }: { provider: MediaCliProvider; active?: boolean }) {
  const { t } = useTranslation(), api = getDesktopBridge()?.mediaCli, projectId = useProjectCanvasStore(s => s.projectId)
  const text = (key: string) => t(`settings.mediaCli.${key}`)
  const [status, setStatus] = React.useState<MediaCliStatus | null>(null), [state, setState] = React.useState<MediaCliState | null>(null)
  const [busy, setBusy] = React.useState(false)
  const discoverModels = React.useCallback(() => api!.syncModels(provider), [api, provider])
  const { start: startModelSync, reset: resetModelSync, loading: syncing, result: synced, error: syncError } = useSettingsModelSync(discoverModels)
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState(''), [link, setLink] = React.useState(''), [name, setName] = React.useState('')
  const [creation, setCreation] = React.useState<{ requestId: string; name: string } | null>(null)
  const epoch = React.useRef(0), locked = React.useRef<symbol | null>(null), accountScope = React.useRef(''), context = React.useRef('')
  const pendingRefresh = React.useRef<(() => void) | null>(null)
  const invalidate = React.useCallback(() => { epoch.current++; pendingRefresh.current = null }, [])
  const release = React.useCallback((operation: symbol) => {
    if (locked.current !== operation) return
    locked.current = null; setBusy(false)
    const pending = pendingRefresh.current; pendingRefresh.current = null; pending?.()
  }, [])
  const refresh = React.useCallback(async (): Promise<void> => {
    if (!api) return
    if (locked.current) {
      pendingRefresh.current = () => { void refresh() }
      return
    }
    const generation = epoch.current, operation = Symbol(); locked.current = operation; setBusy(true); setError('')
    try {
      const next = await api.status(provider)
      if (generation !== epoch.current) return
      setStatus(next); notifyModelOptionsRefresh()
      if (accountScope.current !== next.scope) { accountScope.current = next.scope; resetModelSync(); setState(null) }
      if (!next.loggedIn) { resetModelSync(); setState(null); setError(next.message); return }
      if (!next.modelsInitialized) startModelSync(next.scope)
      const nextState = projectId ? await api.canvases(provider, projectId) : null
      if (generation !== epoch.current) return
      setState(nextState)
    } catch (e) { if (generation === epoch.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { release(operation) }
  }, [api, provider, projectId, release, resetModelSync, startModelSync])
  React.useEffect(() => {
    invalidate(); setMessage(''); setLink(''); setName(''); setCreation(null)
    const key = `${provider}:${projectId}`
    if (context.current !== key) { context.current = key; setState(null) }
    if (active) void refresh()
    const focus = () => { if (active && document.visibilityState !== 'hidden') void refresh() }
    window.addEventListener('focus', focus)
    return () => { invalidate(); window.removeEventListener('focus', focus) }
  }, [refresh, invalidate, active, provider, projectId])
  async function run(action: (generation: number) => Promise<void>, reload = false) {
    if (!api || locked.current) return
    const generation = ++epoch.current, operation = Symbol(); locked.current = operation; setBusy(true); setError(''); setMessage('')
    try {
      await action(generation)
      if (generation === epoch.current && reload) pendingRefresh.current = () => { void refresh() }
    } catch (e) { if (generation === epoch.current) { pendingRefresh.current = null; setMessage(''); setError(e instanceof Error ? e.message : String(e)) } }
    finally { release(operation) }
  }
  const login = () => run(async generation => {
    setMessage(text('loginPending'))
    if (!status?.installed) await api!.install(provider)
    if (generation !== epoch.current) return
    await api!.login(provider)
    if (generation !== epoch.current) return
    setMessage('')
  }, true)
  const select = (id: string) => run(async generation => {
    if (!state?.spaceId) return
    await api!.selectCanvas(provider, { projectId, scope: state.scope, spaceId: state.spaceId, id, name })
    if (generation !== epoch.current) return
    setLink(''); setName(''); setMessage(text('selected'))
  }, true)
  const create = () => run(async generation => {
    if (!state?.spaceId || !creation) return
    const created = await api!.createCanvas(provider, { projectId, scope: state.scope, spaceId: state.spaceId, ...creation })
    if (generation !== epoch.current) return
    setCreation(null); setMessage(text(created.initializing ? 'createdInitializing' : 'created'))
  }, true)
  return <section className="connection-libtv-panel libtv-settings" data-settings-section={provider}>
    <div className="libtv-section-heading"><div><h2>{MEDIA_CLI_NAMES[provider]}</h2><p>{text('hint')}</p></div>
      <button className="libtv-icon-button" aria-label={text('refresh')} disabled={!api || busy} onClick={() => void refresh()}><IconRefresh size={17} /></button></div>
    {!api ? <p role="alert" className="libtv-error">{text('noBridge')}</p> : null}
    <section className="libtv-connection-section"><h2>{text('account')}</h2>
      <div className="libtv-current-canvas"><div className="libtv-current-copy"><span className="libtv-eyebrow">{text(status?.loggedIn ? 'connected' : 'disconnected')}</span><h3>{status?.account || MEDIA_CLI_NAMES[provider]}</h3><p>{status?.version}</p></div>
        <div className="libtv-current-actions">{status?.loggedIn ? <>
          <button className="libtv-button libtv-button-primary" disabled={busy || syncing} onClick={() => startModelSync(status.scope, true)}>{text('sync')}</button>
          <button className="libtv-button" disabled={busy || syncing} onClick={() => void run(async () => { await api!.logout(provider); resetModelSync(); notifyModelOptionsRefresh() }, true)}>{text('logout')}</button>
        </> : <button className="libtv-button libtv-button-primary" disabled={busy || !api} onClick={() => void login()}>{text(busy ? 'working' : status?.installed ? 'login' : 'install')}</button>}</div>
      </div>
      {syncing ? <p className="libtv-message" role="status">{text('syncing')}</p> : synced ? <p className="libtv-message" role="status">{t('settings.mediaCli.synced', synced)}</p> : null}
      {syncError ? <p className="libtv-error" role="alert">{syncError}</p> : null}
    </section>
    {status?.loggedIn ? <section className="libtv-canvas-section"><h2>{text('canvas')}</h2><p className="libtv-empty-notice">{text('canvasHint')}</p>
      {!projectId ? <p>{text('noProject')}</p> : <>
        {busy && !state ? <p className="libtv-message" role="status">{text('loadingCanvases')}</p> : null}
        <div className="libtv-current-canvas"><div className="libtv-current-copy"><h3>{state?.current?.name || text('noCanvas')}</h3></div>
          <button className="libtv-button" disabled={busy || !state?.current || !state.current.url} title={state?.current && !state.current.url ? text('missingLink') : undefined} onClick={() => void run(async () => { if (state?.current) await api!.openCanvas(provider, { projectId, scope: state.scope, spaceId: state.current.spaceId, id: state.current.id }) })}><IconExternalLink size={16} />{text('open')}</button></div>
        <div className="libtv-canvas-picker"><label htmlFor={`${provider}-space`}>{text('space')}</label><select id={`${provider}-space`} disabled={busy || !state} value={state?.spaceId || ''} onChange={event => { const space = event.target.value; setCreation(null); void run(async generation => { const next = await api!.canvases(provider, projectId, space); if (generation === epoch.current) setState(next) }) }}>
          <option value="" disabled>{text('chooseSpace')}</option>{state?.spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}</select></div>
        {provider === 'nadou' ? <p className="libtv-empty-notice">{text('spaceWarning')}</p> : <p className="libtv-empty-notice">{text('manualHint')}</p>}
        <div className="libtv-canvas-picker"><label htmlFor={`${provider}-canvas`}>{text('chooseCanvas')}</label><select id={`${provider}-canvas`} disabled={busy || !state?.spaceId} value={state?.canvases.some(c => c.id === state.current?.id) ? state.current?.id : ''} onChange={event => void select(event.target.value)}>
          <option value="" disabled>{text('placeholder')}</option>{state?.canvases.map(canvas => <option key={canvas.id} value={canvas.id}>{canvas.name}</option>)}</select></div>
        {creation ? <form className="libtv-name-form" onSubmit={event => { event.preventDefault(); void create() }}>
          <label htmlFor={`${provider}-create-name`}>{text('newName')}</label><input id={`${provider}-create-name`} autoFocus value={creation.name} disabled={busy} maxLength={provider === 'xiaoyunque' ? 50 : 200} onChange={event => setCreation({ ...creation, name: event.target.value })} />
          <p className="libtv-empty-notice">{text(provider === 'nadou' ? 'createRootHint' : 'createHint')}</p>
          <div className="libtv-form-actions"><button type="button" className="libtv-button" disabled={busy} onClick={() => setCreation(null)}>{text('cancel')}</button><button className="libtv-button libtv-button-primary" disabled={busy || !creation.name.trim()}>{text('create')}</button></div>
        </form> : <button className="libtv-create-button" disabled={busy || !state?.spaceId || !api?.createCanvas} onClick={() => setCreation({ requestId: crypto.randomUUID(), name: '' })}><IconPlus size={16} />{text('newCanvas')}</button>}
        {state?.current && !state.current.url ? <p className="libtv-empty-notice">{text('missingLink')}</p> : null}
        {provider === 'xiaoyunque' ? <form className="libtv-name-form" onSubmit={event => { event.preventDefault(); if (link.trim()) void select(link.trim()) }}>
          <label htmlFor={`${provider}-link`}>{text('canvasLink')}</label><input id={`${provider}-link`} value={link} disabled={busy} onChange={event => setLink(event.target.value)} />
          <label htmlFor={`${provider}-name`}>{text('canvasName')}</label><input id={`${provider}-name`} value={name} disabled={busy} maxLength={200} onChange={event => setName(event.target.value)} />
          <div className="libtv-form-actions"><button className="libtv-button libtv-button-primary" disabled={busy || !state?.spaceId || !link.trim()}>{text('bind')}</button></div>
        </form> : null}
      </>}
    </section> : null}
    {message ? <p className="libtv-message" role="status">{message}</p> : null}
    {error ? <p className="libtv-error" role="alert">{error}</p> : null}
    <p className="libtv-empty-notice">{text('noGeneration')}</p>
  </section>
}
