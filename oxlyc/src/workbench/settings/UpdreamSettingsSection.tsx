import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconPlus, IconRefresh } from '@tabler/icons-react'
import { isUpdreamKey, isUpdreamTeamId, type UpdreamBridge, type UpdreamCanvasState, type UpdreamLoginInput, type UpdreamStatus } from '../../../electron/catalog/updreamContract'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { ModelChipGroups, type ChipModel } from '../../ui/onboarding/ModelChipGroups'
import { useModelEnabledChanges } from '../../ui/onboarding/useModelEnabledChanges'
import { listWorkbenchModelCatalogModels } from '../api/modelCatalogApi'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useSettingsModelSync } from './useSettingsModelSync'
import './libtvSettings.css'

function errorText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '').replace(/sk-[\x21-\x7e]+/gi, '••••')
}

function UpdreamModels({ scope }: { scope: string }) {
  const { t } = useTranslation()
  const [rows, setRows] = React.useState<ChipModel[]>([])
  const [loaded, setLoaded] = React.useState(false)
  const [error, setError] = React.useState('')
  const { models, setEnabled } = useModelEnabledChanges(rows, setRows, reason => setError(errorText(reason)))
  React.useEffect(() => {
    let active = true
    void listWorkbenchModelCatalogModels({ vendorKey: 'updream', includeCanvasText: true }).then(result => {
      if (!active) return
      setRows(result.filter(row => {
        const meta = row.meta as { updreamScope?: string; updreamAvailable?: boolean } | undefined
        return row.vendorKey === 'updream' && meta?.updreamScope === scope && meta.updreamAvailable === true
      }))
      setLoaded(true)
    }).catch(reason => { if (active) setError(errorText(reason)) })
    return () => { active = false }
  }, [scope])
  const textModels = models.filter(model => model.kind === 'text')
  const mediaModels = models.filter(model => model.kind !== 'text')
  return <>
    {error && <div className="libtv-error" role="alert">{error}</div>}
    {loaded && !rows.length && <p className="libtv-empty-notice">{t('settings.updream.emptyModels')}</p>}
    {rows.length > 0 && <details className="mt-3">
      <summary className="cursor-pointer text-caption text-oxlyc-ink-70">{t('settings.updream.models')}</summary>
      <ModelChipGroups models={mediaModels} connected onToggle={(row, enabled) => setEnabled([row], enabled)} onToggleMany={setEnabled} />
      {textModels.length > 0 && <>
        <p className="mt-3 text-caption text-oxlyc-ink-60">{t('settings.updream.textModels')}</p>
        <ModelChipGroups models={textModels} connected />
      </>}
    </details>}
  </>
}

function ConnectionForm({ status, disabled, onConnect, onGetKey, onCancel }: {
  status: UpdreamStatus
  disabled: boolean
  onConnect: (input: UpdreamLoginInput) => void
  onGetKey: () => void
  onCancel?: () => void
}) {
  const { t } = useTranslation()
  const [apiKey, setApiKey] = React.useState('')
  const [teamId, setTeamId] = React.useState(status.teamId || '')
  const invalidTeam = !isUpdreamTeamId(teamId.trim())
  const invalidKey = !!apiKey.trim() && !isUpdreamKey(apiKey.trim())
  const canConnect = !disabled && !invalidTeam && !invalidKey && (status.configured || !!apiKey.trim())
  return <form className="libtv-name-form" onSubmit={event => {
    event.preventDefault()
    if (!canConnect) return
    onConnect({ apiKey: apiKey.trim(), teamId: teamId.trim() })
    setApiKey('')
  }}>
    <div className="libtv-section-heading flex-wrap">
      <label htmlFor="updream-api-key">{t('settings.updream.key')}</label>
      <button type="button" disabled={disabled} onClick={onGetKey}
        className="inline-flex items-center gap-1 text-caption text-oxlyc-accent hover:underline">
        {t('settings.updream.keyHelp')}<IconExternalLink size={14} aria-hidden />
      </button>
    </div>
    <input id="updream-api-key" type="password" autoComplete="off" spellCheck={false} aria-invalid={invalidKey}
      value={apiKey} disabled={disabled} onChange={event => setApiKey(event.target.value)}
      placeholder={status.configured ? t('settings.updream.savedKey') : 'sk-…'} aria-describedby="updream-key-hint" />
    {invalidKey && <p role="alert" className="libtv-error">{t('settings.updream.invalidKey')}</p>}
    <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60" id="updream-key-hint">{t('settings.updream.keyHint')}</p>
    <label className="mt-4" htmlFor="updream-team-id">{t('settings.updream.teamId')}</label>
    <input id="updream-team-id" inputMode="numeric" autoComplete="off" disabled={disabled} value={teamId}
      placeholder={t('settings.updream.teamHint')} onChange={event => setTeamId(event.target.value)} aria-invalid={invalidTeam} />
    {invalidTeam && <p role="alert" className="libtv-error">{t('settings.updream.invalidTeam')}</p>}
    <div className="libtv-form-actions">
      <button type="submit" disabled={!canConnect} className="libtv-button libtv-button-primary">
        {t(status.needsUpdate ? 'settings.updream.update' : status.installed ? 'settings.updream.login' : 'settings.updream.install')}
      </button>
      {onCancel && <button type="button" className="libtv-button" disabled={disabled} onClick={onCancel}>{t('settings.updream.cancel')}</button>}
      {!status.installed && <span>{t('settings.updream.installHint')}</span>}
    </div>
  </form>
}

type Operation = (bridge: UpdreamBridge, current: () => boolean) => Promise<void>
type Pending = 'checking' | 'installing' | 'verifying' | 'loading' | 'working'

export function UpdreamSettingsSection({ active }: { active: boolean }) {
  const { t, i18n } = useTranslation()
  const api = getDesktopBridge()?.updream
  const projectId = useProjectCanvasStore(state => state.projectId)
  const [status, setStatus] = React.useState<UpdreamStatus | null>(null)
  const [projects, setProjects] = React.useState<UpdreamCanvasState | null>(null)
  const [creation, setCreation] = React.useState<{ requestId: string; name: string } | null>(null)
  const [editing, setEditing] = React.useState(false)
  const [pending, setPending] = React.useState<Pending | null>(null)
  const [message, setMessage] = React.useState('')
  const [error, setError] = React.useState('')
  const discover = React.useCallback(() => api!.syncModels(), [api])
  const sync = useSettingsModelSync(discover)
  const { start, reset, loading: syncing } = sync
  const busy = !!pending
  const epoch = React.useRef(0)
  const lock = React.useRef(false)
  const queuedRefresh = React.useRef<(() => void) | null>(null)
  const invalidate = React.useCallback(() => {
    epoch.current++
    queuedRefresh.current = null
  }, [])

  // A project switch waits for an in-flight write to finish, then reads the new binding.
  const run = React.useCallback(async (action: Operation, phase: Pending = 'working') => {
    if (!api || lock.current) return
    const generation = epoch.current
    const current = () => generation === epoch.current
    lock.current = true
    setPending(phase)
    setError('')
    setMessage('')
    try {
      await action(api, current)
    } catch (reason) {
      if (current()) setError(errorText(reason))
    } finally {
      lock.current = false
      if (current()) setPending(null)
      const queued = queuedRefresh.current
      queuedRefresh.current = null
      queued?.()
    }
  }, [api])

  const loadAccount = React.useCallback(async (bridge: UpdreamBridge, current: () => boolean, login?: UpdreamStatus) => {
    const next = login ?? await bridge.status()
    if (!current()) return
    setStatus(next)
    setProjects(null)
    setCreation(null)
    notifyModelOptionsRefresh()
    if (!next.loggedIn) {
      reset()
      if (next.message) setError(errorText(next.message))
      return
    }
    if (login) setEditing(false)
    if (login || !next.modelsInitialized) start(next.scope, !!login)
    if (!projectId) return
    setPending('loading')
    const list = await bridge.canvases(projectId)
    if (!current()) return
    if (list.scope !== next.scope || list.projectId !== projectId) {
      setError(t('settings.updream.unavailable'))
      return
    }
    setProjects(list)
  }, [projectId, reset, start, t])

  React.useEffect(() => {
    setEditing(false)
    setProjects(null)
    setCreation(null)
    const refresh = () => { void run(loadAccount, 'checking') }
    if (active) {
      if (lock.current) queuedRefresh.current = refresh
      else refresh()
    }
    return invalidate
  }, [active, invalidate, loadAccount, run])

  const connect = (input: UpdreamLoginInput) => {
    const install = !status?.installed || status.needsUpdate
    void run(async (bridge, current) => {
      if (install) {
        await bridge.install()
        if (current()) {
          setStatus(previous => previous && { ...previous, installed: true, needsUpdate: false })
          setPending('verifying')
        }
      }
      const next = await bridge.login(input)
      if (current()) await loadAccount(bridge, current, next)
      else notifyModelOptionsRefresh()
    }, install ? 'installing' : 'verifying')
  }
  const disconnect = () => void run(async (bridge, current) => {
    await bridge.logout()
    notifyModelOptionsRefresh()
    if (!current()) return
    setEditing(false)
    setStatus(null)
    reset()
    await loadAccount(bridge, current)
  })
  const bind = (id?: string) => void run(async (bridge, current) => {
    if (!projects || (!id && !creation?.name.trim())) return
    const input = { projectId, scope: projects.scope }
    const next = id
      ? await bridge.selectCanvas({ ...input, id })
      : await bridge.createCanvas({ ...input, requestId: creation!.requestId, name: creation!.name.trim() })
    if (!current()) return
    setProjects(next)
    setCreation(null)
    setMessage(t(id ? 'settings.updream.selected' : 'settings.updream.created'))
  })
  const bound = projects?.current
  const connected = status?.loggedIn
  const synced = sync.scope === status?.scope ? sync.result : null
  const syncError = sync.scope === status?.scope ? sync.error : ''
  const canEdit = !busy && !syncing
  return <section className="connection-libtv-panel libtv-settings" data-settings-section="updream" aria-busy={busy}>
    <div className="libtv-section-heading">
      <div><h2>Updream</h2><p>{t('settings.updream.hint')}</p></div>
      <button type="button" className="libtv-button" disabled={!api || busy} onClick={() => void run(loadAccount, 'checking')}>
        <IconRefresh size={16} aria-hidden />{t(status?.configured ? 'settings.updream.refresh' : 'settings.updream.checkStatus')}
      </button>
    </div>
    {!api && <p role="alert" className="libtv-error">{t('settings.updream.noBridge')}</p>}
    {status && <section className="libtv-connection-section">
      {(connected || status.configured) && <div className="libtv-current-canvas">
        <div className="libtv-current-copy">
          <span className="libtv-eyebrow">{t(connected ? 'settings.updream.connected' : 'settings.updream.unavailable')}</span>
          <h3>{status.accountName || 'Updream'}</h3>
          <p>{status.teamId ? t('settings.updream.team', { id: status.teamId }) : t('settings.updream.personal')}</p>
          {connected && status.points !== undefined && <p>{t('settings.updream.balance', { points: status.points.toLocaleString(i18n.language) })}</p>}
        </div>
        <div className="libtv-current-actions flex-wrap">
          {connected && <button type="button" className="libtv-button libtv-button-primary" disabled={!canEdit} onClick={() => start(status.scope, true)}>{t('settings.updream.sync')}</button>}
          {connected && !editing && <button type="button" className="libtv-button" disabled={!canEdit} onClick={() => setEditing(true)}>{t('settings.updream.change')}</button>}
          <button type="button" className="libtv-button" disabled={!canEdit} onClick={disconnect}>{t('settings.updream.logout')}</button>
        </div>
      </div>}
      {connected && syncing && <p role="status" className="libtv-message">{t('settings.updream.syncing')}</p>}
      {connected && !syncing && synced && !syncError && <p role="status" className="libtv-message">
        {t(synced.skipped || synced.restricted ? 'settings.updream.partial' : 'settings.updream.synced', synced)}
        {synced.message && <span className="block">{errorText(synced.message)}</span>}
      </p>}
      {connected && syncError && <div role="alert" className="libtv-error">{errorText(syncError)}</div>}
      {active && connected && !editing && !syncing && (synced || status.modelsInitialized) &&
        <UpdreamModels key={status.scope} scope={status.scope} />}
      {active && (!connected || editing) && <ConnectionForm key={status.scope} status={status} disabled={!canEdit}
        onConnect={connect} onGetKey={() => void run(bridge => bridge.openKeyPage())}
        onCancel={connected ? () => { setEditing(false); setError('') } : undefined} />}
    </section>}
    {pending && pending !== 'working' && <p role="status" className="libtv-message">{t(`settings.updream.${pending}`)}</p>}
    {error && <p role="alert" className="libtv-error">{error}</p>}
    {connected && !editing && <section className="libtv-canvas-section">
      <div className="libtv-section-heading">
        <div><h2>{t('settings.updream.projects')}</h2><p>{t(projectId ? 'settings.updream.projectHint' : 'settings.updream.noLocalProject')}</p></div>
      </div>
      {projects && <div className="libtv-canvas-picker mt-4">
        <label htmlFor="updream-canvas-choice">{t('settings.updream.choose')}</label>
        <select id="updream-canvas-choice" disabled={busy || !projects.canvases.length}
          value={projects.missing ? '' : bound?.id || ''} onChange={event => bind(event.target.value)}>
          <option disabled value="">{t(projects.canvases.length ? 'settings.updream.placeholder' : 'settings.updream.empty')}</option>
          {projects.canvases.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        {projects.missing && <p className="libtv-empty-notice">{t('settings.updream.missing')}</p>}
        <div className="libtv-form-actions">
          {!creation && <button type="button" className="libtv-button" disabled={busy}
            onClick={() => setCreation({ requestId: crypto.randomUUID(), name: '' })}><IconPlus size={16} aria-hidden />{t('settings.updream.newProject')}</button>}
          {bound && !projects.missing && <button type="button" className="libtv-button" disabled={busy}
            onClick={() => void run(bridge => bridge.openCanvas({ projectId, scope: projects.scope, id: bound.id }))}>
            <IconExternalLink size={16} aria-hidden />{t('settings.updream.open')}
          </button>}
        </div>
        {creation && <form className="libtv-name-form" onSubmit={event => { event.preventDefault(); bind() }}>
          <label htmlFor="updream-canvas-name">{t('settings.updream.projectName')}</label>
          <input id="updream-canvas-name" autoFocus maxLength={100} value={creation.name} disabled={busy}
            onChange={event => setCreation({ requestId: crypto.randomUUID(), name: event.target.value })} />
          <div className="libtv-form-actions">
            <button type="submit" className="libtv-button libtv-button-primary" disabled={busy || !creation.name.trim()}>{t('settings.updream.create')}</button>
            <button type="button" className="libtv-button" disabled={busy} onClick={() => setCreation(null)}>{t('settings.updream.cancel')}</button>
          </div>
        </form>}
        {message && <p role="status" className="libtv-message">{message}</p>}
      </div>}
    </section>}
  </section>
}
