import type { RoleApiType } from '../../desktop/roleApiTypes'
import React from 'react'
import { IconDeviceFloppy, IconPlus, IconTrash, IconPlug, IconExternalLink, IconCheck, IconX, IconRefresh, IconLoader2, IconChevronDown } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { confirmDialog, DesignSwitch, OxlycSelect } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { getAssistantRole } from '../ai/assistantRoles'
import { readWindowUrlParam } from '../windowUrlParam'
import { ROLE_API_PRESETS } from './roleApiPresets'
import { cn } from '../../utils/cn'
import { GeneralTextApiSummary, TextApiPicker } from './TextApiSettings'
import { useTextApis } from './textApiState'
import { migrateTextApiPreferences } from '../ai/textApiPreferenceMigration'
import { useNativeTextCompatibility } from './nativeTextCompatibility'

type RoleRow = { id: string; name?: string; builtIn?: boolean }
type ConnectionState = 'idle' | 'testing' | 'verified' | 'failed'

type RoleFiles = {
  soul: string
  wikiReadEnabled: boolean
  skills: Array<{ name: string; content: string }>
  apiMode: 'general' | 'catalog' | 'custom'
  catalogVendorKey?: string
  catalogModelKey?: string
  customApiBaseUrl: string
  customApiKey: string
  customApiModel: string
  customApiType: RoleApiType
}

type NativeSkillItem = { category: string; directoryName: string; name: string; description: string; filePath: string }
type NativeSkillGroup = { category: string; description: string; skills: NativeSkillItem[] }

const EMPTY_FILES: RoleFiles = { soul: '', wikiReadEnabled: false, skills: [], apiMode: 'general', customApiBaseUrl: '', customApiKey: '', customApiModel: '', customApiType: 'openai-compatible' }

export function RoleManagementSection(): JSX.Element {
  const { t } = useTranslation()
  const projectId = readWindowUrlParam('projectId') || ''
  const [roles, setRoles] = React.useState<RoleRow[]>([])
  const [roleId, setRoleId] = React.useState('director')
  const [files, setFiles] = React.useState<RoleFiles>(EMPTY_FILES)
  const textApis = useTextApis()
  const compatibility = useNativeTextCompatibility()
  const accountApiDisabled = files.customApiType === 'codex-login' && !compatibility.enabled
  const loadRequest = React.useRef(0)
  const invalidateLoad = React.useCallback(() => { ++loadRequest.current }, [])
  const [loadedRole, setLoadedRole] = React.useState('')
  const [defaultsAvailable, setDefaultsAvailable] = React.useState(false)
  const [restoring, setRestoring] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const [connectionState, setConnectionState] = React.useState<ConnectionState>('idle')
  const [connectionError, setConnectionError] = React.useState('')
  const [modelOptions, setModelOptions] = React.useState<string[]>([])
  const [loadingModels, setLoadingModels] = React.useState(false)
  const [modelLoadError, setModelLoadError] = React.useState('')
  const [showModelPicker, setShowModelPicker] = React.useState(false)
  const [nativeGroups, setNativeGroups] = React.useState<NativeSkillGroup[]>([])
  const [nativeTotal, setNativeTotal] = React.useState(0)
  const [nativeOpen, setNativeOpen] = React.useState(false)
  // 自建 skill 折叠面板：记录当前展开的 skill 索引集合。默认全部折叠，
  // 只显示技能名；点击行头展开后才能看到并编辑技能内容，节省纵向空间。
  const [openSkills, setOpenSkills] = React.useState<Set<number>>(new Set())

  // 加载 Hermes 原生（bundled）skills，供「原生 skill」折叠面板展示。
  React.useEffect(() => {
    getDesktopBridge()?.roleProfiles?.nativeSkills()
      .then((result) => {
        if (result?.ok) {
          setNativeGroups(result.groups || [])
          setNativeTotal(result.total || 0)
        }
      })
      .catch(() => { /* 后端未暴露时静默降级，仅显示 0 个原生 skill。 */ })
  }, [])

  React.useEffect(() => {
    if (!projectId) return
    void getDesktopBridge()?.roleProfiles?.list(projectId).then((roleResult) => {
      const nextRoles = Array.isArray(roleResult?.roles) ? roleResult.roles as RoleRow[] : []
      setRoles(nextRoles)
      if (nextRoles.length && !nextRoles.some((role) => role.id === roleId)) setRoleId(nextRoles[0].id)
    }).catch(() => setMessage(t('settings.roles.loadFailed')))
  }, [projectId, roleId, t])

  // 加载当前角色的 SOUL/skill 设置（getSettings → readHermesRoleSkills）。
  // 刷新只读取 Hermes 当前内容；恢复母版是独立的用户操作。
  const loadFiles = React.useCallback(async () => {
    if (!projectId || !roleId) return
    const requestId = ++loadRequest.current
    setLoadedRole('')
    setDefaultsAvailable(false)
    setMessage('')
    // 切换角色时重置模型列表状态，避免残留上一个角色的数据。
    setModelOptions([])
    setModelLoadError('')
    setShowModelPicker(false)
    try {
      await migrateTextApiPreferences(projectId)
      const result = await getDesktopBridge()?.roleProfiles?.getSettings(projectId, roleId)
      if (requestId !== loadRequest.current) return
      if (!result?.ok) throw new Error('load failed')
      setFiles(result?.settings || EMPTY_FILES)
      setLoadedRole(roleId)
      setDefaultsAvailable(result.defaultsAvailable === true)
    } catch {
      if (requestId === loadRequest.current) setMessage(t('settings.roles.loadFailed'))
    }
  }, [projectId, roleId, t])

  React.useEffect(() => {
    void loadFiles()
    return invalidateLoad
  }, [loadFiles, invalidateLoad])

  // 手动刷新只读取当前内容，不覆盖用户修改。
  const refresh = async () => {
    if (!projectId || !roleId || refreshing) return
    setRefreshing(true)
    try {
      await loadFiles()
    } finally {
      setRefreshing(false)
    }
  }

  const save = async () => {
    if (!projectId || !roleId || loadedRole !== roleId) return
    setBusy(true)
    setMessage('')
    try {
      const result = await getDesktopBridge()?.roleProfiles?.saveSettings(projectId, roleId, files)
      if (!result?.ok) throw new Error(t('settings.roles.saveFailed'))
      setMessage(result.syncWarning ? `${t('settings.roles.saved')} ${result.syncWarning}` : t('settings.roles.saved'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('settings.roles.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const restoreDefaults = async () => {
    const api = getDesktopBridge()?.roleProfiles?.restoreDefaults
    if (!api || busy || refreshing || loadedRole !== roleId) return
    const name = roles.find(role => role.id === roleId)?.name || roleId
    const confirmed = await confirmDialog({
      title: t('settings.roles.restoreTitle', { name }),
      message: t('settings.roles.restoreConfirm'),
      confirmLabel: t('settings.roles.restoreDefault'),
    })
    if (!confirmed) return
    setBusy(true)
    setRestoring(true)
    setMessage('')
    invalidateLoad()
    try {
      const result = await api(projectId, roleId)
      if (!result.ok) throw new Error(t('settings.roles.restoreFailed'))
      setFiles(current => ({ ...current, soul: result.settings.soul, skills: result.settings.skills }))
      setOpenSkills(new Set())
      setMessage(t('settings.roles.restored', { path: [result.backupPath, result.projectBackupPath].filter(Boolean).join('；') }))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('settings.roles.restoreFailed'))
    } finally {
      setBusy(false)
      setRestoring(false)
    }
  }

  const runConnectionTest = async (
    apiType: RoleApiType,
    baseUrl: string,
    apiKey: string,
    model: string,
  ) => {
    const bridge = getDesktopBridge()
    if (apiType === 'codex-login') {
      if (!compatibility.enabled) {
        setConnectionState('failed')
        setConnectionError(t('settings.roles.accountCompatibilityDisabled'))
        return
      }
      setConnectionState('testing')
      setConnectionError('')
      try {
        const result = await bridge?.roleProfiles?.codexLogin?.()
        setConnectionState(result?.ok ? 'verified' : 'failed')
        setConnectionError(result?.error || '')
      } catch (error) {
        setConnectionState('failed')
        setConnectionError(error instanceof Error ? error.message : String(error))
      }
      return
    }
    if (!bridge?.onboarding?.testConnection) return
    if (!apiKey.trim()) {
      setConnectionState('failed')
      setConnectionError(t('settings.roles.testNeedsKey'))
      return
    }
    setConnectionState('testing')
    setConnectionError('')
    try {
      const result = await bridge.onboarding.testConnection({
        baseUrl,
        apiKey,
        modelId: model || undefined,
        providerKind: apiType,
      })
      if (result.ok) {
        setConnectionState('verified')
      } else {
        setConnectionState('failed')
        setConnectionError(result.error || t('settings.roles.connectionUntested'))
      }
    } catch (e) {
      setConnectionState('failed')
      setConnectionError(e instanceof Error ? e.message : String(e))
    }
  }

  /** 拉取 API 返回的可用模型列表，用于下拉选择（自动识别模型名称）。 */
  const fetchModelList = React.useCallback(async (
    apiType: RoleApiType,
    baseUrl: string,
    apiKey: string,
    presetModel?: string,
  ) => {
    const bridge = getDesktopBridge()
    if (apiType === 'codex-login') {
      if (!bridge?.codexAgent?.models) return
      setLoadingModels(true)
      setModelLoadError('')
      try {
        const result = await bridge.codexAgent.models(true)
        if (!result.ok) throw new Error(result.error || t('settings.roles.noModelsFound'))
        const ids = result.status?.models || []
        const selected = presetModel || files.customApiModel.trim()
        setModelOptions(selected && !ids.includes(selected) ? [selected, ...ids] : ids)
        setShowModelPicker(ids.length > 0)
      } catch (error) {
        setModelLoadError(error instanceof Error ? error.message : String(error))
      } finally { setLoadingModels(false) }
      return
    }
    if (!bridge?.onboarding?.listModels) return
    if (!baseUrl.trim()) {
      setModelLoadError(t('settings.roles.fetchModelsNeedsUrlKey'))
      return
    }
    setLoadingModels(true)
    setModelLoadError('')
    try {
      const result = await bridge.onboarding.listModels({
        baseUrl,
        apiKey,
        providerKind: apiType,
      })
      if (result.ok && result.models && result.models.length > 0) {
        const ids = Array.from(new Set(result.models.map(s => s.trim()).filter(Boolean)))
        // 确保预设的推荐模型始终在选项列表里（即使 API 没返回它，下拉也不会丢失当前值）。
        const modelToEnsure = presetModel || files.customApiModel.trim()
        if (modelToEnsure && !ids.includes(modelToEnsure)) {
          ids.unshift(modelToEnsure)
        }
        setModelOptions(ids)
        setShowModelPicker(true)
      } else if (result.ok) {
        setModelOptions([])
        setShowModelPicker(false)
        setModelLoadError(t('settings.roles.noModelsFound'))
      } else {
        setModelOptions([])
        setShowModelPicker(false)
        setModelLoadError(result.error || t('settings.roles.noModelsFound'))
      }
    } catch (e) {
      setModelOptions([])
      setShowModelPicker(false)
      setModelLoadError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingModels(false)
    }
  }, [t, files.customApiModel])

  /** 一键套用大厂预设：填好协议 + 地址 + 推荐模型，若有 Key 顺便自动测连 + 拉取模型列表。 */
  const applyPreset = (preset: (typeof ROLE_API_PRESETS)[number]) => {
    setFiles((current) => ({
      ...current,
      apiMode: 'custom',
      customApiType: preset.apiType,
      customApiBaseUrl: preset.baseUrl,
      customApiModel: preset.model,
    }))
    setConnectionState('idle')
    setConnectionError('')
    // 已有 Key 时点预设即自动测连 + 自动识别模型列表，省一步。
    if (files.customApiKey.trim()) {
      void runConnectionTest(preset.apiType, preset.baseUrl, files.customApiKey, preset.model)
      void fetchModelList(preset.apiType, preset.baseUrl, files.customApiKey, preset.model)
    } else {
      // 没有 Key 时不主动拉取（避免误报错误），等用户填好 Key 再手动点击「获取模型列表」。
      setShowModelPicker(false)
    }
  }

  const handleTestConnection = () => {
    void runConnectionTest(files.customApiType, files.customApiBaseUrl, files.customApiKey, files.customApiModel)
  }

  const handleFetchModels = () => {
    void fetchModelList(files.customApiType, files.customApiBaseUrl, files.customApiKey, files.customApiModel)
  }
  const roleOptions = roles.map((role) => {
    const definition = getAssistantRole(role.id)
    const label = role.name || (definition.nameKey ? t(definition.nameKey) : role.id)
    return { value: role.id, label }
  })

  if (!projectId) return <p className="text-body-sm text-oxlyc-ink-60">{t('settings.roles.projectRequired')}</p>

  return (
    <div>
      <div className="mb-1 text-body font-medium text-oxlyc-ink">{t('settings.roles.title')}</div>
      <p className="mb-5 mt-1 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.roles.hint')}</p>
      <div className="space-y-4">
        <OxlycSelect ariaLabel={t('settings.roles.choose')} value={roleId} options={roleOptions} onChange={setRoleId} disabled={busy} />
        {defaultsAvailable ? <div className="flex items-center justify-between gap-3 rounded-oxlyc border border-oxlyc-line p-3">
          <p className="m-0 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.roles.restoreHint')}</p>
          <button type="button" disabled={busy || refreshing || loadedRole !== roleId} onClick={() => void restoreDefaults()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-pill border border-oxlyc-line px-3 text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 disabled:opacity-50">
            <IconRefresh size={15} className={restoring ? 'animate-spin' : undefined} /> {restoring ? t('settings.roles.restoring') : t('settings.roles.restoreDefault')}
          </button>
        </div> : null}
        <div className="rounded-oxlyc border border-oxlyc-line bg-oxlyc-bg p-3">
          <span className="mb-1.5 block text-caption text-oxlyc-ink-60">{t('settings.roles.api')}</span>
          <OxlycSelect
            ariaLabel={t('settings.roles.api')}
            value={files.apiMode}
            options={[
              { value: 'general', label: t('settings.roles.generalApi') },
              { value: 'catalog', label: t('settings.textApi.roleCatalog') },
              { value: 'custom', label: t('settings.roles.customApi') },
            ]}
            onChange={(value) => setFiles((current) => ({ ...current, apiMode: value === 'custom' ? 'custom' : value === 'catalog' ? 'catalog' : 'general' }))}
          />
          <span className="mt-1 block text-micro text-oxlyc-ink-40">{t('settings.textApi.modesHint')}</span>
          {files.apiMode === 'general' ? <GeneralTextApiSummary data={textApis.data} /> : null}
          {files.apiMode === 'catalog' ? <div className="mt-3 space-y-2">
            <TextApiPicker data={textApis.data} value={files.catalogVendorKey && files.catalogModelKey ? { vendorKey: files.catalogVendorKey, modelKey: files.catalogModelKey } : null}
              onChange={ref => setFiles(current => ({ ...current, catalogVendorKey: ref.vendorKey, catalogModelKey: ref.modelKey }))} />
            <p className="text-caption text-oxlyc-ink-60">{t('settings.textApi.roleHint')}</p>
          </div> : null}
          {textApis.error ? <p className="text-caption text-workbench-danger">{textApis.error}</p> : null}
          {files.apiMode === 'custom' ? (
            <div className="mt-3 grid gap-3 border-t border-oxlyc-line pt-3">
              <div>
                <span className="mb-1.5 block text-caption text-oxlyc-ink-60">{t('settings.roles.presets')}</span>
                <div className="flex flex-wrap gap-1.5">
                  {ROLE_API_PRESETS.map((preset) => {
                    const active = files.customApiBaseUrl === preset.baseUrl && files.customApiModel === preset.model
                    return (
                      <span
                        key={preset.id}
                        className={cn(
                          'inline-flex h-7 items-center overflow-hidden rounded-pill border transition-colors',
                          active
                            ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-accent'
                            : 'border-oxlyc-line text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
                        )}
                      >
                        <button
                          type="button"
                          title={preset.baseUrl || preset.apiType}
                          onClick={() => applyPreset(preset)}
                          className="h-full pl-2.5 pr-1 text-caption"
                        >
                          {t(preset.labelKey)}
                        </button>
                        <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="grid h-full place-items-center px-1.5 text-oxlyc-ink-30 hover:text-oxlyc-accent" title={t('settings.roles.getKey')}>
                          <IconExternalLink size={12} />
                        </a>
                      </span>
                    )
                  })}
                </div>
              </div>
              <OxlycSelect ariaLabel={t('settings.roles.apiType')} value={files.customApiType} options={[...(compatibility.enabled || files.customApiType === 'codex-login' ? [{ value: 'codex-login', label: t('settings.roles.codexLogin'), disabled: !compatibility.enabled }] : []), { value: 'openai-responses', label: 'OpenAI Responses' }, { value: 'openai-compatible', label: 'OpenAI Compatible' }, { value: 'anthropic', label: 'Anthropic' }]} onChange={(value) => {
                setFiles((current) => ({ ...current, customApiType: value as RoleApiType, ...(value === 'codex-login' ? { customApiModel: 'gpt-6-astra' } : {}) }))
                setConnectionState('idle')
                setShowModelPicker(false)
                setModelLoadError('')
              }} />
              {files.customApiType === 'codex-login' ? <p className="text-caption text-oxlyc-ink-60">{t(accountApiDisabled ? 'settings.roles.accountCompatibilityDisabled' : 'settings.roles.codexHint')}</p> : <>
              <input value={files.customApiBaseUrl} onChange={(event) => setFiles((current) => ({ ...current, customApiBaseUrl: event.target.value }))} placeholder={t('settings.roles.apiBaseUrl')} className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
              <input type="password" value={files.customApiKey} onChange={(event) => setFiles((current) => ({ ...current, customApiKey: event.target.value }))} placeholder={t('settings.roles.apiKey')} autoComplete="off" className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
              </>}
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  {showModelPicker && modelOptions.length > 0 ? (
                    <OxlycSelect
                      ariaLabel={t('settings.roles.apiModel')}
                      value={files.customApiModel}
                      options={modelOptions.map((m) => ({ value: m, label: m }))}
                      onChange={(value) => setFiles((current) => ({ ...current, customApiModel: value }))}
                      placeholder={t('settings.roles.apiModel')}
                      triggerMaxWidth={220}
                      className="min-w-0 flex-1"
                    />
                  ) : (
                    <input
                      value={files.customApiModel}
                      onChange={(event) => setFiles((current) => ({ ...current, customApiModel: event.target.value }))}
                      placeholder={t('settings.roles.apiModel')}
                      className="h-9 min-w-0 flex-1 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent"
                    />
                  )}
                  <button
                    type="button"
                    onClick={handleFetchModels}
                    disabled={loadingModels || accountApiDisabled}
                    title={t('settings.roles.fetchModels')}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line px-3 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 disabled:opacity-50"
                  >
                    {loadingModels ? <IconLoader2 size={14} className="animate-spin" /> : <IconRefresh size={14} />}
                    {loadingModels ? t('settings.roles.fetchingModels') : t('settings.roles.fetchModels')}
                  </button>
                </div>
                {modelLoadError ? (
                  <div className="flex items-center gap-1 text-micro text-oxlyc-danger">
                    <IconX size={12} />
                    <span className="line-clamp-2">{modelLoadError}</span>
                  </div>
                ) : null}
                {showModelPicker && modelOptions.length > 0 ? (
                  <div className="text-micro text-oxlyc-ink-40">
                    {t('settings.roles.modelsFetchedHint', { count: modelOptions.length })}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={connectionState === 'testing' || accountApiDisabled} onClick={handleTestConnection} className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-oxlyc-ink px-3 text-caption font-medium text-oxlyc-paper disabled:opacity-50">
                  <IconPlug size={14} /> {connectionState === 'testing' ? t('settings.roles.testing') : t(files.customApiType === 'codex-login' ? 'settings.roles.codexCheck' : 'settings.roles.testConnection')}
                </button>
                {connectionState === 'verified' ? (
                  <span className="inline-flex items-center gap-1 text-caption text-oxlyc-accent"><IconCheck size={14} />{t(files.customApiType === 'codex-login' ? 'settings.roles.codexReady' : 'settings.roles.connectionOk')}</span>
                ) : null}
                {connectionState === 'failed' ? (
                  <span className="inline-flex items-center gap-1 text-caption text-oxlyc-danger"><IconX size={14} />{connectionError || t('settings.roles.connectionUntested')}</span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        <div className={cn(
          'flex items-center justify-between gap-4 rounded-oxlyc border p-3 transition-colors',
          files.wikiReadEnabled
            ? 'border-oxlyc-accent bg-oxlyc-accent-soft'
            : 'border-oxlyc-line bg-oxlyc-bg',
        )}>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="text-body-sm font-medium text-oxlyc-ink">{t('settings.roles.hermesWiki')}</div>
              <span className={cn(
                'rounded-pill px-2 py-0.5 text-micro font-medium',
                files.wikiReadEnabled
                  ? 'bg-oxlyc-accent text-white'
                  : 'bg-oxlyc-ink-10 text-oxlyc-ink-50',
              )}>
                {files.wikiReadEnabled ? t('settings.roles.hermesWikiEnabled') : t('settings.roles.hermesWikiDisabled')}
              </span>
            </div>
            <div className="mt-0.5 text-caption text-oxlyc-ink-50">{t('settings.roles.hermesWikiHint')}</div>
          </div>
          <DesignSwitch
            checked={files.wikiReadEnabled}
            aria-label={t('settings.roles.hermesWiki')}
            onChange={(event) => {
              const wikiReadEnabled = event.currentTarget.checked
              setFiles((value) => ({ ...value, wikiReadEnabled }))
            }}
          />
        </div>
        <label className="block">
          <span className="mb-1.5 block text-caption text-oxlyc-ink-60">{t('settings.roles.soulFile')}</span>
          <textarea value={files.soul} onChange={(event) => setFiles((v) => ({ ...v, soul: event.target.value }))} className="min-h-32 w-full resize-y rounded-oxlyc border border-oxlyc-line bg-oxlyc-bg p-3 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
        </label>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-caption text-oxlyc-ink-60">{t('settings.roles.skills')} <span className="text-oxlyc-ink-40">({files.skills.length})</span></span>
            <button type="button" onClick={() => { const idx = files.skills.length; setFiles((value) => ({ ...value, skills: [...value.skills, { name: `skill-${idx + 1}.md`, content: '' }] })); setOpenSkills((prev) => new Set(prev).add(idx)) }} className="inline-flex h-7 items-center gap-1 rounded-pill border border-oxlyc-line px-2.5 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05">
              <IconPlus size={13} /> {t('settings.roles.addSkill')}
            </button>
          </div>
          {files.skills.length === 0 ? <div className="rounded-oxlyc border border-dashed border-oxlyc-line p-3 text-caption text-oxlyc-ink-40">{t('settings.roles.noSkills')}</div> : null}
          {files.skills.map((skill, index) => {
            const expanded = openSkills.has(index)
            return (
              <div key={`${skill.name}-${index}`} className="rounded-oxlyc border border-oxlyc-line bg-oxlyc-bg">
                <button
                  type="button"
                  onClick={() => setOpenSkills((prev) => { const next = new Set(prev); if (next.has(index)) next.delete(index); else next.add(index); return next })}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                  aria-expanded={expanded}
                >
                  <span className="min-w-0 truncate font-mono text-caption text-oxlyc-ink-80">{skill.name || t('settings.roles.untitledSkill')}</span>
                  <span className={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}><IconChevronDown size={14} className="text-oxlyc-ink-40" /></span>
                </button>
                {expanded ? (
                  <div className="border-t border-oxlyc-line p-3">
                    <div className="mb-2 flex gap-2">
                      <input value={skill.name} onChange={(event) => setFiles((value) => ({ ...value, skills: value.skills.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item) }))} className="h-8 min-w-0 flex-1 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
                      <button type="button" aria-label={t('settings.roles.removeSkill')} onClick={() => setFiles((value) => ({ ...value, skills: value.skills.filter((_, itemIndex) => itemIndex !== index) }))} className="grid size-8 place-items-center rounded-oxlyc-sm text-oxlyc-ink-40 hover:bg-oxlyc-danger/10 hover:text-oxlyc-danger"><IconTrash size={14} /></button>
                    </div>
                    <textarea value={skill.content} onChange={(event) => setFiles((value) => ({ ...value, skills: value.skills.map((item, itemIndex) => itemIndex === index ? { ...item, content: event.target.value } : item) }))} placeholder={t('settings.roles.skillPlaceholder')} className="min-h-24 w-full resize-y rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper p-3 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
                  </div>
                ) : null}
              </div>
            )
          })}

          {/* 路线 A：Hermes 原生（bundled）skills 折叠面板 */}
          <div className="rounded-oxlyc border border-oxlyc-line bg-oxlyc-bg">
            <button
              type="button"
              onClick={() => setNativeOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
              aria-expanded={nativeOpen}
            >
              <span className="flex items-center gap-2 text-caption text-oxlyc-ink-70">
                <span className="inline-block size-1.5 rounded-full bg-oxlyc-accent" />
                {t('settings.roles.nativeSkills')}
                <span className="text-oxlyc-ink-40">({nativeTotal})</span>
              </span>
              <span className={`transition-transform ${nativeOpen ? 'rotate-180' : ''}`}><IconChevronDown size={14} className="text-oxlyc-ink-40" /></span>
            </button>
            {nativeOpen ? (
              <div className="border-t border-oxlyc-line px-3 pb-3 pt-2">
                {nativeGroups.length === 0 ? (
                  <p className="text-caption text-oxlyc-ink-40">{t('settings.roles.noNativeSkills')}</p>
                ) : (
                  <div className="space-y-3">
                    {nativeGroups.map((group) => (
                      <div key={group.category}>
                        <div className="mb-1 flex items-baseline gap-2">
                          <span className="text-caption font-medium text-oxlyc-ink-70">{group.category}</span>
                          <span className="text-micro text-oxlyc-ink-40">({group.skills.length})</span>
                        </div>
                        {group.description ? <p className="mb-1 text-micro text-oxlyc-ink-40">{group.description}</p> : null}
                        <div className="space-y-1">
                          {group.skills.map((skill) => (
                            <div key={`${group.category}-${skill.directoryName}`} className="rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 py-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-caption text-oxlyc-ink-80">{skill.name}</span>
                                <span className="text-micro text-oxlyc-ink-40">{skill.directoryName}</span>
                              </div>
                              {skill.description ? <p className="mt-0.5 text-micro leading-relaxed text-oxlyc-ink-60">{skill.description}</p> : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-oxlyc-line pt-4">
          <span className="text-caption text-oxlyc-ink-60">{message}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshing || busy}
              onClick={() => void refresh()}
              title={t('settings.roles.refreshHint')}
              className="inline-flex h-9 items-center gap-1.5 rounded-pill border border-oxlyc-line px-3 text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 disabled:opacity-50"
            >
              <IconRefresh size={15} className={refreshing ? 'animate-spin' : undefined} /> {refreshing ? t('settings.roles.refreshing') : t('settings.roles.refresh')}
            </button>
            <button type="button" disabled={busy || loadedRole !== roleId} onClick={() => void save()} className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-oxlyc-ink px-4 text-body-sm text-oxlyc-paper disabled:opacity-50">
              <IconDeviceFloppy size={15} /> {busy && !restoring ? t('settings.roles.saving') : t('settings.roles.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
