import React from 'react'
import { IconChevronDown } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycSelect } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { RoleApiSettings, RoleConnectionState } from '../../desktop/roleApiTypes'
import { migrateTextApiPreferences } from '../ai/textApiPreferenceMigration'
import { currentProject, useSettingsProject } from './useSettingsProject'
import { crewRoleLabel } from './crewRoleLabel'
import { GeneralTextApiSummary, TextApiPicker } from './TextApiSettings'
import { useTextApis } from './textApiState'
import { useNativeTextCompatibility } from './nativeTextCompatibility'
import { CustomRoleApi } from './CustomRoleApi'

type Props = { defaultOpen?: boolean; request?: number }

// Only projects with existing overrides need this panel. A legacy shortcut can
// explicitly open it to explain how to select a model for a new BOT.
export function ProjectRoleApis(props: Props): React.JSX.Element {
  const projectId = useSettingsProject()
  return <ProjectConnections key={projectId} projectId={projectId} {...props} />
}

function ProjectConnections({ projectId, defaultOpen = false, request = 0 }: Props & { projectId: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [roles, setRoles] = React.useState<RoleConnectionState[] | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [retry, setRetry] = React.useState(0)
  const [roleId, setRoleId] = React.useState('')
  const [open, setOpen] = React.useState(defaultOpen || request > 0)
  const [saving, setSaving] = React.useState(false)
  const shortcut = defaultOpen || request > 0
  const trigger = React.useRef<HTMLButtonElement>(null)
  const panelId = React.useId()

  React.useEffect(() => {
    let active = true
    async function load() {
      const maintenance = getDesktopBridge()?.roleProfiles?.maintenance
      if (!projectId || !maintenance) {
        if (projectId && getDesktopBridge()?.roleProfiles) throw new Error()
        setRoles([])
        return
      }
      await migrateTextApiPreferences(projectId)
      const result = await maintenance(projectId, 'connections')
      if (!result.ok) throw new Error()
      if (!active) return
      const existing = result.roles.filter(role => role.settingsUnavailable || role.apiMode !== 'general' || role.hasCustomApi)
      setRoles(existing)
      setRoleId(existing[0]?.id || '')
    }
    setFailed(false)
    void load().catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [projectId, retry])

  React.useEffect(() => {
    if (!shortcut) return
    setOpen(true)
    trigger.current?.focus({ preventScroll: true })
    trigger.current?.scrollIntoView({ block: 'nearest' })
  }, [shortcut, request, roles])

  if (!shortcut && !failed && !roles?.length) return null
  return <section data-project-role-apis className="mb-4 rounded-oxlyc border border-oxlyc-line text-oxlyc-ink">
    <button type="button" ref={trigger} className="flex w-full items-center justify-between gap-3 p-3 text-body-sm font-medium"
      aria-controls={panelId} aria-expanded={open} disabled={saving} onClick={() => setOpen(value => !value)}>
      {t('settings.roles.title')}<IconChevronDown size={16} aria-hidden className={open ? 'rotate-180' : undefined} />
    </button>
    <div id={panelId} hidden={!open} className="space-y-3 px-3 pb-3">
      {open && (failed ? <p role="alert" className="text-caption text-workbench-danger">{t('settings.roles.loadFailed')}{' '}
        <button type="button" onClick={() => setRetry(value => value + 1)}>{t('settings.roles.refresh')}</button>
      </p> : !roles ? <p role="status">{t('settings.roles.refreshing')}</p> : !roles.length ?
        <p className="text-caption text-oxlyc-ink-60">{t(projectId ? 'settings.roles.empty' : 'settings.roles.projectRequired')}</p> : <>
          <p className="text-caption text-oxlyc-ink-60">{t('settings.roles.hint')}</p>
          <OxlycSelect ariaLabel={t('settings.roles.choose')} value={roleId} disabled={saving}
            options={roles.map(role => ({ value: role.id, label: crewRoleLabel(role, t) }))} onChange={setRoleId} />
          {roles.find(role => role.id === roleId)?.settingsUnavailable
            ? <p role="alert" className="text-caption text-workbench-danger">{t('settings.roles.unavailable')}</p>
            : <ApiEditor key={roleId} projectId={projectId} roleId={roleId} saving={saving} setSaving={setSaving} />}
        </>)}
    </div>
  </section>
}

// Never submit the full snapshot. Inactive credentials remain in the project's
// existing store and are not copied into the shared model catalog.
function connectionPatch(draft: RoleApiSettings): Partial<RoleApiSettings> {
  const { apiMode, catalogVendorKey, catalogModelKey, customApiType, customApiModel, customApiBaseUrl, customApiKey } = draft
  if (apiMode === 'general') return { apiMode }
  if (apiMode === 'catalog') return { apiMode, catalogVendorKey, catalogModelKey }
  if (customApiType === 'codex-login') return { apiMode, customApiType, customApiModel }
  return { apiMode, customApiType, customApiModel, customApiBaseUrl, customApiKey }
}

function ApiEditor({ projectId, roleId, saving, setSaving }: {
  projectId: string; roleId: string; saving: boolean; setSaving: (value: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState<RoleApiSettings>()
  const [retry, setRetry] = React.useState(0)
  const [failed, setFailed] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const textApis = useTextApis()
  const compatibility = useNativeTextCompatibility()

  React.useEffect(() => {
    let active = true
    async function load() {
      const profiles = getDesktopBridge()?.roleProfiles
      const read = profiles?.getApiSettings ?? profiles?.getSettings
      const result = await read?.(projectId, roleId)
      if (!result?.ok) throw new Error()
      if (!active) return
      const { apiMode, catalogVendorKey, catalogModelKey, customApiType, customApiModel, customApiBaseUrl,
        customApiKey, customApiKeyUnavailable } = result.settings
      setDraft({ roleId, apiMode, catalogVendorKey, catalogModelKey, customApiType, customApiModel, customApiBaseUrl,
        customApiKey, customApiKeyUnavailable })
    }
    setFailed(false)
    void load().catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [projectId, roleId, retry])

  if (failed) return <p role="alert" className="text-caption text-workbench-danger">{t('settings.roles.loadFailed')}{' '}
    <button type="button" onClick={() => setRetry(value => value + 1)}>{t('settings.roles.refresh')}</button>
  </p>
  if (!draft) return <p role="status">{t('settings.roles.refreshing')}</p>

  const update = (changes: Partial<RoleApiSettings>) => {
    setMessage('')
    setDraft({ ...draft, ...changes })
  }
  const save = async () => {
    if (currentProject() !== projectId || saving) return
    setSaving(true)
    setMessage('')
    try {
      const result = await getDesktopBridge()?.roleProfiles?.saveSettings(projectId, roleId, connectionPatch(draft))
      if (!result?.ok) throw new Error(t('settings.roles.saveFailed'))
      setMessage([t('settings.roles.saved'), result.syncWarning].filter(Boolean).join(' '))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('settings.roles.saveFailed'))
    } finally { setSaving(false) }
  }
  const isLogin = draft.customApiType === 'codex-login'
  const invalid = draft.apiMode === 'catalog'
    ? !textApis.data?.choices.some(item => item.available && item.vendorKey === draft.catalogVendorKey && item.modelKey === draft.catalogModelKey)
    : draft.apiMode === 'custom' && (isLogin ? !compatibility.enabled : draft.customApiKeyUnavailable && !draft.customApiKey.trim())
  return <fieldset className="min-w-0 space-y-2" disabled={saving}>
    <span className="block text-caption text-oxlyc-ink-60">{t('settings.roles.api')}</span>
    <OxlycSelect ariaLabel={t('settings.roles.api')} value={draft.apiMode} options={[
      { value: 'general', label: t('settings.roles.generalApi') },
      { value: 'catalog', label: t('settings.textApi.roleCatalog') },
      { value: 'custom', label: t('settings.roles.customApi') },
    ]} onChange={value => update({ apiMode: value as RoleApiSettings['apiMode'] })} />
    {draft.apiMode === 'general' && <GeneralTextApiSummary data={textApis.data} />}
    {draft.apiMode === 'catalog' && <>
      <TextApiPicker data={textApis.data} value={draft.catalogVendorKey && draft.catalogModelKey
        ? { vendorKey: draft.catalogVendorKey, modelKey: draft.catalogModelKey } : null}
        onChange={ref => update({ catalogVendorKey: ref.vendorKey, catalogModelKey: ref.modelKey })} />
      <p className="text-caption text-oxlyc-ink-60">{t('settings.textApi.roleHint')}</p>
    </>}
    {draft.apiMode === 'custom' && <CustomRoleApi draft={draft} update={update} allowLogin={compatibility.enabled} />}
    {textApis.error && <p role="alert" className="text-caption text-workbench-danger">{textApis.error}</p>}
    <div className="flex flex-wrap items-center gap-3 pt-1">
      <button type="button" disabled={saving || invalid} onClick={() => void save()}
        className="rounded-pill bg-oxlyc-ink px-4 py-2 text-caption font-medium text-oxlyc-paper disabled:opacity-50">
        {t(saving ? 'settings.roles.saving' : 'settings.roles.save')}
      </button>
      <span role="status" className="text-caption">{message}</span>
    </div>
  </fieldset>
}
