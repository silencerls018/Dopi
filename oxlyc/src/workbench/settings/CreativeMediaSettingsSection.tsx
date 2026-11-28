import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh, IconPlus, IconExternalLink } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { CREATIVE_NAMES, type CreativeProvider, type CreativeStatus, type CreativeProjects, type CreativeJobView } from '../../../electron/catalog/creativeMediaContract'
import { cliRecord as rec, cliArray as list } from '../../../electron/catalog/mediaCliContract'
import { useSettingsModelSync } from './useSettingsModelSync'
import './libtvSettings.css'
import './creativeMediaSettings.css'

export function CreativeMediaSettingsSection({ provider, active }: { provider: CreativeProvider; active: boolean }) {
  const { t } = useTranslation(), api = getDesktopBridge()?.creativeMedia, projectId = useProjectCanvasStore(s => s.projectId)
  const text = (key: string) => t(`settings.creativeMedia.${key}`)
  const [status, setStatus] = React.useState<CreativeStatus | null>(null), [projects, setProjects] = React.useState<CreativeProjects | null>(null)
  const [jobs, setJobs] = React.useState<CreativeJobView[]>([]), [key, setKey] = React.useState(''), [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState('')
  const [jobsError, setJobsError] = React.useState('')
  const discoverModels = React.useCallback(() => api!.sync(provider), [api, provider])
  const { start: startModelSync, reset: resetModelSync, loading: syncing, result: synced, error: syncError } = useSettingsModelSync(discoverModels)
  const [creation, setCreation] = React.useState<{ requestId: string; name: string } | null>(null)
  const epoch = React.useRef(0), locked = React.useRef<symbol | null>(null), accountScope = React.useRef(''), context = React.useRef('')
  const pendingRefresh = React.useRef<(() => void) | null>(null)
  // Changing tabs/projects invalidates rendered results, but does not cancel the main-process work.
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
      if (!next.connected) { accountScope.current = ''; resetModelSync(); setProjects(null); setJobs([]); setError(next.message); return }
      if (next.scope !== accountScope.current) { accountScope.current = next.scope; resetModelSync(); setJobs([]); setProjects(null) }
      if (!next.modelsInitialized) startModelSync(next.scope)
      setJobsError('')
      if (projectId) void api.jobs(provider, projectId).then(value => {
        if (generation === epoch.current) setJobs(value)
      }, failure => { if (generation === epoch.current) setJobsError(failure instanceof Error ? failure.message : String(failure)) })
      const nextProjects = provider === 'flova' && projectId ? await api.projects(projectId) : null
      if (generation !== epoch.current) return
      setProjects(nextProjects)
    } catch (e) { if (generation === epoch.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { release(operation) }
  }, [api, projectId, provider, release, resetModelSync, startModelSync])
  React.useEffect(() => {
    invalidate(); setMessage(''); setKey(''); setCreation(null)
    const key = `${provider}:${projectId}`
    if (context.current !== key) { context.current = key; setJobs([]); setJobsError(''); setProjects(null) }
    if (active) void refresh()
    const focus = () => { if (active && document.visibilityState !== 'hidden') void refresh() }
    window.addEventListener('focus', focus)
    return () => { invalidate(); window.removeEventListener('focus', focus) }
  }, [refresh, active, invalidate, projectId, provider])
  React.useEffect(() => {
    if (!api || !active || !status?.connected || !projectId) return
    let cancelled = false, checking = false
    const timer = window.setInterval(async () => {
      if (locked.current || checking || document.visibilityState === 'hidden') return
      checking = true; const generation = epoch.current
      try { const next = await api.jobs(provider, projectId); if (!cancelled && generation === epoch.current) setJobs(next) } catch { /* Explicit refresh displays connection errors. */ }
      finally { checking = false }
    }, 10_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [api, active, status?.connected, projectId, provider])
  async function run(action: (generation: number) => Promise<void>, reload = true) {
    if (!api || locked.current) return
    const generation = ++epoch.current, operation = Symbol(); locked.current = operation; setBusy(true); setError(''); setMessage('')
    try {
      await action(generation)
      if (generation === epoch.current) {
        setMessage('')
        if (reload) pendingRefresh.current = () => { void refresh() }
      }
    } catch (e) {
      if (generation === epoch.current) {
        // A focus refresh queued during authorization must not immediately erase its failure.
        pendingRefresh.current = null; setMessage(''); setError(e instanceof Error ? e.message : String(e))
      }
    }
    finally { release(operation) }
  }
  return <section className="connection-libtv-panel libtv-settings" data-settings-section={provider}>
    <div className="libtv-section-heading"><div><h2>{CREATIVE_NAMES[provider]}</h2><p>{text(`${provider}Hint`)}</p></div>
      <button className="libtv-icon-button" aria-label={text('refresh')} disabled={!api || busy} onClick={() => void refresh()}><IconRefresh size={17} /></button></div>
    {!api ? <p className="libtv-error" role="alert">{text('noBridge')}</p> : null}
    <section className="libtv-connection-section"><h2>{text('account')}</h2>
      <div className="libtv-current-canvas"><div className="libtv-current-copy"><span className="libtv-eyebrow">{text(status?.connected ? provider === 'flova' ? 'connected' : 'configured' : 'disconnected')}</span><h3>{CREATIVE_NAMES[provider]}</h3><p>{status?.version}</p></div>
        <div className="libtv-current-actions">{status?.connected ? <>
          <button className="libtv-button libtv-button-primary" disabled={busy || syncing} onClick={() => startModelSync(status.scope, true)}>{text('sync')}</button>
          <button className="libtv-button" disabled={busy || syncing} onClick={() => void run(async () => { await api!.disconnect(provider); resetModelSync(); notifyModelOptionsRefresh() })}>{text('disconnect')}</button>
        </> : provider === 'flova' ? <button className="libtv-button libtv-button-primary" disabled={busy || !api} onClick={() => void run(async () => { setMessage(text('loginPending')); await api!.login() })}>{text(busy ? 'working' : status?.installed ? 'login' : 'install')}</button> : null}</div>
      </div>
      {syncing ? <p className="libtv-message" role="status">{text('syncing')}</p> : synced ? <p className="libtv-message" role="status">{t('settings.creativeMedia.synced', synced)}</p> : null}
      {syncError ? <p className="libtv-error" role="alert">{syncError}</p> : null}
      {provider !== 'flova' ? <><form className="libtv-name-form" onSubmit={event => { event.preventDefault(); const value = key; setKey(''); void run(() => api!.saveKey(provider, value)) }}>
        <label htmlFor={`${provider}-key`}>{text('key')}</label><input id={`${provider}-key`} type="password" autoComplete="off" value={key} disabled={busy || !api} onChange={event => setKey(event.target.value)} />
        <div className="libtv-form-actions"><button className="libtv-button libtv-button-primary" disabled={busy || !key.trim() || !api}>{text('save')}</button>
          <button type="button" className="libtv-button" disabled={!api || busy} onClick={() => void run(() => api!.open(provider), false)}>{text('keyHelp')}</button></div>
      </form><p className="libtv-empty-notice">{text('apiBoundary')}</p></> : null}
    </section>
    {status?.connected ? <section className="libtv-canvas-section"><h2>{text('project')}</h2>
      {!projectId ? <p>{text('noProject')}</p> : provider === 'flova' ? <>
        {busy && !projects ? <p className="libtv-message" role="status">{text('loadingProjects')}</p> : null}
        <div className="libtv-canvas-picker"><label htmlFor="flova-project">{text('chooseProject')}</label><select id="flova-project" value={projects?.current?.id || ''} disabled={busy || !projects} onChange={event => { const id = event.target.value, scope = projects!.scope; void run(async generation => {
          const selected = await api!.select({ projectId, scope, id })
          if (generation === epoch.current) setProjects(current => current?.scope === scope ? { ...current, current: selected } : current)
        }, false) }}>
          <option value="" disabled>{text('chooseProject')}</option>{projects?.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></div>
        <div className="libtv-current-canvas"><div className="libtv-current-copy"><h3>{projects?.current?.name || text('chooseProject')}</h3></div>
          <button className="libtv-button" disabled={busy || !projects?.current} onClick={() => void run(() => api!.open(provider, projectId), false)}><IconExternalLink size={16} />{text('open')}</button></div>
        {creation ? <form className="libtv-name-form" onSubmit={event => { event.preventDefault(); if (status?.scope) void run(async generation => { await api!.createProject({ projectId, scope: status.scope, ...creation }); if (generation === epoch.current) setCreation(null) }) }}>
          <label htmlFor="flova-create-name">{text('newName')}</label><input id="flova-create-name" autoFocus maxLength={200} disabled={busy} value={creation.name} onChange={event => setCreation({ ...creation, name: event.target.value })} />
          <div className="libtv-form-actions"><button type="button" className="libtv-button" disabled={busy} onClick={() => setCreation(null)}>{text('cancel')}</button><button className="libtv-button libtv-button-primary" disabled={busy || !creation.name.trim()}>{text('create')}</button></div>
        </form> : <button className="libtv-create-button" disabled={busy || !api?.createProject || !status.scope} onClick={() => setCreation({ requestId: crypto.randomUUID(), name: '' })}><IconPlus size={16} />{text('newProject')}</button>}
      </> : <p className="libtv-empty-notice">{text('noCanvas')}</p>}
    </section> : null}
    {status?.connected && projectId ? <section className="libtv-canvas-section"><div className="libtv-section-heading"><h2>{text('jobs')}</h2><button className="libtv-button" disabled={busy} onClick={() => void refresh()}>{text('refreshJobs')}</button></div>
      {jobsError ? <p className="libtv-error" role="alert">{jobsError}</p> : null}
      {!jobs.length ? <p className="libtv-empty-notice">{text('noJobs')}</p> : jobs.map(job => <details key={job.id} className="creative-job" open={job.canConfirm || job.status === 'waiting' || job.status === 'uncertain'}>
        <summary><strong>{text(job.status)}</strong><span>{job.prompt.slice(0, 100)}</span></summary>
        <p className="libtv-empty-notice">{new Date(job.createdAt).toLocaleString()} · {job.id}</p>
        {job.plan ? <><h3>{text('review')}</h3>{list(job.plan.steps).map((value, index) => { const step = rec(value); return <div key={index}><h4>{String(step.step || index + 1)}</h4><pre className="creative-plan">{typeof step.stepOutput === 'string' ? step.stepOutput : JSON.stringify(step.stepOutput, null, 2)}</pre></div> })}
          <p>{rec(job.plan.billCtx).estimatedStoryPoints != null ? t('settings.creativeMedia.points', { points: String(rec(job.plan.billCtx).estimatedStoryPoints) }) : text('unknownPoints')}</p>
          <details><summary>{text('fullPlan')}</summary><pre className="creative-plan">{JSON.stringify(job.plan, null, 2)}</pre></details></> : null}
        {provider === 'flova' && job.status === 'waiting' ? <><p>{text('externalReview')}</p>{job.pending?.length ? <pre className="creative-plan">{JSON.stringify(job.pending, null, 2)}</pre> : null}</> : null}
        {job.error ? <p className="libtv-error" role="alert">{job.error}</p> : null}
        <div className="libtv-current-actions">{job.canConfirm ? <button className="libtv-button libtv-button-primary" disabled={busy} onClick={() => void run(() => api!.confirmPlan(projectId, job.id, status.scope))}>{text('confirm')}</button> : null}
          {job.canOpen ? <button className="libtv-button" disabled={busy} onClick={() => void run(() => api!.open(provider, projectId, job.id), false)}>{text(provider === 'flova' ? 'open' : 'openService')}</button> : null}</div>
      </details>)}
    </section> : null}
    {message ? <p className="libtv-message" role="status">{message}</p> : null}
    {error ? <p className="libtv-error" role="alert">{error}</p> : null}
    <p className="libtv-empty-notice">{text('noGeneration')}</p>
  </section>
}
