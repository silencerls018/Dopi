import React from 'react'
import { IconChevronDown, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { confirmDialog, DesignSwitch, OxlycSelect } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { RoleMaintenanceState } from '../../desktop/roleApiTypes'
import { currentProject, useSettingsProject } from './useSettingsProject'
import { AgentRuntimeSettingsButton } from './AgentRuntimeSettingsCard'
import { CrewCollaborationSection } from './CrewCollaborationSection'
import { crewRoleLabel } from './crewRoleLabel'

export function CrewAdvancedSettings(): React.JSX.Element | null {
  const { t } = useTranslation()
  const panelId = React.useId()
  const projectId = useSettingsProject()
  // Mount only on first expansion. Folding the panel keeps ongoing writes and backup paths visible on return.
  const [open, setOpen] = React.useState<boolean | null>(null)
  const bridge = getDesktopBridge()
  if (!bridge?.settings?.collaboration && !bridge?.roleProfiles?.maintenance) return null

  return <section data-crew-advanced data-crew-collaboration className="rounded-oxlyc-sm border border-oxlyc-line">
    <button
      type="button"
      aria-expanded={!!open}
      aria-controls={panelId}
      className="flex w-full items-center justify-between gap-3 rounded-oxlyc-sm p-3 text-left text-body-sm font-medium text-oxlyc-ink hover:bg-oxlyc-ink-05"
      onClick={() => setOpen(!open)}
    >
      {t('settings.crewAdvanced.title')}
      <IconChevronDown size={16} aria-hidden="true" className={open ? 'rotate-180' : undefined} />
    </button>
    <div id={panelId} hidden={!open}>
      {open !== null && <>
        <CrewCollaborationSection />
        {bridge?.roleProfiles?.maintenance && (projectId
          ? <ProjectCrewSettings key={projectId} projectId={projectId} expanded={open} />
          : <p className="border-t border-oxlyc-line p-3 text-caption text-oxlyc-ink-60">{t('settings.crewAdvanced.projectHint')}</p>)}
      </>}
    </div>
  </section>
}

function ProjectCrewSettings({ projectId, expanded }: { projectId: string; expanded: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const wikiHintId = React.useId()
  const [roles, setRoles] = React.useState<RoleMaintenanceState[] | null>(null)
  const [selected, setSelected] = React.useState('')
  const [failed, setFailed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [restoreMessage, setRestoreMessage] = React.useState('')
  const [backups, setBackups] = React.useState<string[]>([])
  const [wikiMessage, setWikiMessage] = React.useState('')
  const [error, setError] = React.useState('')
  const active = React.useRef(false)
  const loading = React.useRef(false)

  const load = React.useCallback(async () => {
    if (loading.current) return
    loading.current = true
    setFailed(false)
    try {
      const result = await getDesktopBridge()?.roleProfiles?.maintenance?.(projectId)
      if (result?.ok && Array.isArray(result.roles)) setRoles(result.roles)
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      loading.current = false
    }
  }, [projectId])

  React.useEffect(() => {
    active.current = expanded
    if (expanded && !roles && !failed) void load()
    return () => { active.current = false }
  }, [expanded, roles, failed, load])

  if (failed) return <p role="alert" className="border-t border-oxlyc-line p-3 text-caption text-workbench-danger">
    {t('settings.crewAdvanced.loadFailed')}{' '}
    <button type="button" className="underline" onClick={() => void load()}>{t('common.retry')}</button>
  </p>
  if (!roles) return <p role="status" className="border-t border-oxlyc-line p-3 text-caption text-oxlyc-ink-60">{t('common.loading')}</p>

  const localized = roles.map(role => ({ ...role, name: crewRoleLabel(role, t) }))
  const available = localized.filter(role => !role.settingsUnavailable)
  const templates = available.filter(role => role.defaultsAvailable)
  const template = templates.find(role => role.id === selected) ?? templates[0]
  const wikiRoles = available.filter(role => role.wikiHasContent || role.wikiReadEnabled)

  const restore = async () => {
    if (busy || !template || currentProject() !== projectId) return
    setBusy(true)
    try {
      const { name } = template
      const confirmed = await confirmDialog({
        title: t('settings.crewAdvanced.restoreTitle', { name }),
        message: t('settings.crewAdvanced.restoreConfirm'),
        confirmLabel: t('settings.crewAdvanced.restore'),
        danger: true,
      })
      if (!confirmed || !active.current || currentProject() !== projectId) return
      setError('')
      setBackups([])
      setRestoreMessage(t('settings.crewAdvanced.restoring'))
      const result = await getDesktopBridge()?.roleProfiles?.restoreDefaults?.(projectId, template.id)
      if (!result?.ok) throw new Error(t('settings.crewAdvanced.restoreFailed'))
      setBackups([result.backupPath, ...(result.projectBackupPath ? [result.projectBackupPath] : [])])
      setRestoreMessage(t('settings.crewAdvanced.restored', { name }))
    } catch (cause) {
      // Partial restores include the shared backup location in the bridge error.
      setRestoreMessage('')
      setError(cause instanceof Error && cause.message ? cause.message : t('settings.crewAdvanced.restoreFailed'))
    } finally {
      setBusy(false)
    }
  }

  const saveWiki = async (role: RoleMaintenanceState, wikiReadEnabled: boolean) => {
    if (busy || currentProject() !== projectId) return
    setBusy(true)
    setWikiMessage('')
    setError('')
    try {
      const result = await getDesktopBridge()?.roleProfiles?.saveSettings(projectId, role.id, { wikiReadEnabled })
      if (!result?.ok || result.settings.wikiReadEnabled !== wikiReadEnabled) {
        setError(t('settings.crewAdvanced.wikiFailed'))
        return
      }
      setRoles(roles.map(item => item.id === role.id ? { ...item, wikiReadEnabled } : item))
      setWikiMessage(t(wikiReadEnabled ? 'settings.crewAdvanced.wikiEnabled' : 'settings.crewAdvanced.wikiDisabled', { name: role.name }))
      if (result.syncWarning) setError(result.syncWarning)
    } catch {
      setError(t('settings.crewAdvanced.wikiFailed'))
    } finally {
      setBusy(false)
    }
  }

  return <div aria-busy={busy}>
    {localized.filter(role => role.settingsUnavailable).map(role => <p key={role.id} role="alert" className="p-3 text-caption text-workbench-danger">
      <strong>{role.name}</strong> {t('settings.roles.unavailable')}
    </p>)}
    {template && getDesktopBridge()?.roleProfiles?.restoreDefaults && (
      <div className="border-t border-oxlyc-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <h4 className="text-body-sm text-oxlyc-ink">{t('settings.crewAdvanced.templates')}</h4>
            <p className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.crewAdvanced.restoreHint')}</p>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <OxlycSelect
              ariaLabel={t('settings.crewAdvanced.choose')}
              value={template.id}
              disabled={busy}
              options={templates.map(role => ({ value: role.id, label: role.name }))}
              onChange={setSelected}
            />
            <AgentRuntimeSettingsButton disabled={busy} className="inline-flex items-center gap-1" onClick={() => void restore()}>
              <IconRefresh size={15} aria-hidden="true" />{t('settings.crewAdvanced.restore')}
            </AgentRuntimeSettingsButton>
          </div>
        </div>
        {restoreMessage && <div role="status" className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">
          {restoreMessage}
          {backups.length > 0 && <ul>{backups.map(path => <li key={path} className="select-text break-all">{path}</li>)}</ul>}
        </div>}
      </div>
    )}
    {wikiRoles.length > 0 && <div data-crew-wiki className="border-t border-oxlyc-line p-3">
      <h4 className="text-body-sm text-oxlyc-ink">{t('settings.crewAdvanced.wiki')}</h4>
      <p id={wikiHintId} className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.crewAdvanced.wikiHint')}</p>
      {wikiRoles.map(role => <div key={role.id} className="mt-3 flex items-center justify-between gap-3">
        <span className="break-words text-body-sm text-oxlyc-ink">{role.name}</span>
        <DesignSwitch
          checked={role.wikiReadEnabled}
          disabled={busy}
          aria-label={t('settings.crewAdvanced.wikiLabel', { name: role.name })}
          aria-describedby={wikiHintId}
          onChange={event => void saveWiki(role, event.currentTarget.checked)}
        />
      </div>)}
    </div>}
    {wikiMessage && <p role="status" className="px-3 pb-3 text-caption text-oxlyc-ink-60">{wikiMessage}</p>}
    {error && <p role="alert" className="select-text break-all px-3 pb-3 text-caption text-workbench-danger">{error}</p>}
  </div>
}
