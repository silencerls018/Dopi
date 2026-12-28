/**
 * 供应商接入卡（apimart / kie 等已知供应商复用，P4 通用第一）。
 *
 * 方案 A：折成一行摘要（FoldableModelCard），点开 body 才露出 key 区 + 模型 chip + 推广。
 * - 待接入：默认展开，body 显 key 输入 + 解锁。
 * - 已连通：默认折叠；展开后 key 区显「已保存 · 更换/断开」，模型 chip 点亮。
 * 填 key → upsertVendorApiKey（后端零改动，模型已 seed）。模型清单从 catalog 派生。
 * 接入地址可就地编辑 → upsertVendor 只改 baseUrlHint（seed 存在即跳过，用户改动不被启动刷回）。
 * 样张：docs/design/mockups/onboarding-panel-A.html
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconKey, IconExternalLink, IconPencil, IconRefresh } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { confirmDialog } from '../../design'
import type { KnownVendor } from '../../config/knownVendors'
import { FoldableModelCard } from './FoldableModelCard'
import { ModelChipGroups, type ChipModel } from './ModelChipGroups'
import { VendorModelDiscovery } from './VendorModelDiscovery'
import { useRunningHubModelRefresh } from './useRunningHubModelRefresh'
import { isRunningHubStandardAccessDenied } from '../../../electron/catalog/runninghubAccessMessage'
import { ElevenConnectionPanel } from '../../workbench/music/ElevenConnectionPanel'
import { useElevenConnection } from '../../workbench/music/useElevenConnection'

type VendorOnboardCardProps = {
  directory: KnownVendor
  /** catalog 里的供应商显示名（vendor.name）。 */
  vendorName: string
  /** catalog 里的 baseUrlHint（信息展示用）。 */
  baseUrl: string
  /** 该供应商是否已绑定 key（catalog vendor.hasApiKey）。 */
  hasApiKey: boolean
  connected?: boolean
  elevenCli?: 'connected' | 'disconnected'
  /** 该供应商的预置模型（从 catalog 派生）。 */
  models: ChipModel[]
  /** 模型启停（选中=进节点模型列表；取消=隐藏）。传入则 chip 可点选。 */
  onToggleModel?: (model: ChipModel, enabled: boolean) => void
  onToggleModels?: (models: ChipModel[], enabled: boolean) => void
  /** key 绑定/清除后刷新外层。 */
  onChanged: () => void
}

type ConnectionState = 'idle' | 'testing' | 'verified' | 'failed'

export function VendorOnboardCard({
  directory,
  vendorName,
  baseUrl,
  hasApiKey,
  connected = hasApiKey,
  elevenCli,
  models,
  onToggleModel,
  onToggleModels,
  onChanged,
}: VendorOnboardCardProps): React.JSX.Element {
  const { t } = useTranslation()
  // 已连通默认折叠 key 输入（显「已保存」）；点「更换」展开输入。
  const [editing, setEditing] = React.useState(!hasApiKey)
  // 多段凭证（如火山语音 App ID + Access Token）的草稿，按字段 key 存；单段家只有一个字段。
  const [drafts, setDrafts] = React.useState<Record<string, string>>({})
  const isEleven = directory.vendorKey === 'elevenlabs'
  const connection = useElevenConnection(isEleven)
  const [saving, setBusy] = React.useState(false)
  const busy = saving || Boolean(connection.busy)
  const [error, setError] = React.useState('')
  const [urlEditing, setUrlEditing] = React.useState(false)
  const [urlDraft, setUrlDraft] = React.useState('')
  const [connectionState, setConnectionState] = React.useState<ConnectionState>('idle')
  const modelRefresh = useRunningHubModelRefresh(onChanged)
  const refreshRunningHub = modelRefresh.refresh

  React.useEffect(() => {
    setEditing(!hasApiKey)
    if (!hasApiKey) setConnectionState('idle')
  }, [hasApiKey])

  const accessDenied = directory.vendorKey === 'runninghub' && models.some(model => (model.meta as Record<string, unknown> | undefined)?.runninghubAccessDenied)
  const accessAllowed = directory.vendorKey === 'runninghub' && models.some(model => (model.meta as Record<string, unknown> | undefined)?.runninghubAccessStatus === 'allowed')
  const visibleModels = models.filter(model => !(model.meta as Record<string, unknown> | undefined)?.runninghubAccessDenied)
  const total = visibleModels.length

  // 凭证字段：档案声明了 credentialFields 就按声明渲染多框；否则退化成单框（沿用 credentialPlaceholder）。
  const fields = React.useMemo(
    () =>
      directory.credentialFields ?? [
        {
          key: 'apiKey',
          label: '',
          placeholder: directory.credentialPlaceholder ?? t('onboardingProviders.vendorCard.defaultKeyPlaceholder'),
          secret: true,
        },
      ],
    [directory.credentialFields, directory.credentialPlaceholder, t],
  )
  const isMulti = fields.length > 1

  const setDraft = React.useCallback((key: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [key]: value }))
  }, [])

  const handleUnlock = React.useCallback(async () => {
    const parts = fields.map((field) => (drafts[field.key] ?? '').trim())
    if (parts.some((part) => !part)) {
      setError(
        isMulti
          ? t('onboardingProviders.vendorCard.fillAllCredentials')
          : t('onboardingProviders.vendorCard.pasteApiKeyFirst'),
      )
      return
    }
    // 多段拼成单串存进唯一 key 槽（火山语音 → APP_ID:ACCESS_KEY）；后端按同一分隔符拆。
    const apiKey = parts.join(directory.credentialJoin ?? ':')
    const bridge = getDesktopBridge()
    if (!bridge) return
    setBusy(true)
    setError('')
    try {
      await bridge.modelCatalog.upsertVendorApiKey(directory.vendorKey, { apiKey, enabled: true })
      setDrafts({})
      setEditing(false)
      setConnectionState(directory.connectionTest === 'models' ? 'testing' : 'idle')
      onChanged()
      // 保存是本地同步写入；网络探测放到旁路，避免把用户锁在卡片上 12 秒。
      setBusy(false)
      if (directory.vendorKey === 'runninghub') await refreshRunningHub()
      if (directory.vendorKey === 'elevenlabs' && bridge.music?.refreshModels &&
        (await bridge.music.elevenConnection?.('status'))?.mode !== 'cli') {
        const result = await bridge.music.refreshModels()
        setError(result.message)
        onChanged()
      }
      // 只对明确声明兼容 GET /models 的供应商自动测试；原生供应商的健康端点不同，
      // 不能拿通用 OpenAI 探针误报「连接失败」。保存永远不被网络阻塞。
      if (directory.connectionTest === 'models' && baseUrl) {
        const result = await bridge.onboarding.testConnection({
          baseUrl,
          apiKey,
          probe: 'reachability',
          autoProbe: false,
        })
        if (result.ok) {
          setConnectionState('verified')
        } else {
          setConnectionState('failed')
          setError(
            t('onboardingProviders.vendorCard.connectionTestFailed', {
              message: result.error || t('onboardingProviders.vendorCard.connectionUntested'),
            }),
          )
        }
      }
    } catch (e) {
      setError(
        t('onboardingProviders.vendorCard.unlockFailed', { message: e instanceof Error ? e.message : String(e) }),
      )
    } finally {
      setBusy(false)
    }
  }, [fields, drafts, isMulti, directory.vendorKey, directory.credentialJoin, directory.connectionTest, baseUrl, onChanged, t, refreshRunningHub])

  const handleDisconnect = React.useCallback(async () => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    const ok = await confirmDialog({
      title: isEleven ? t('settings.eleven.removeKey') : t('onboardingProviders.vendorCard.disconnectTitle'),
      message: isEleven ? t('settings.eleven.removeKeyHint') : t('onboardingProviders.vendorCard.disconnectMessage', { name: vendorName }),
      confirmLabel: isEleven ? t('settings.eleven.removeKey') : t('onboardingProviders.vendorCard.disconnect'),
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    setError('')
    try {
      bridge.modelCatalog.clearVendorApiKey(directory.vendorKey)
      onChanged()
    } catch (e) {
      setError(
        t('onboardingProviders.vendorCard.disconnectFailed', { message: e instanceof Error ? e.message : String(e) }),
      )
    } finally {
      setBusy(false)
    }
  }, [directory.vendorKey, vendorName, onChanged, t, isEleven])

  const handleSaveBaseUrl = React.useCallback(() => {
    const next = urlDraft.trim().replace(/\/+$/, '')
    if (!/^https?:\/\/\S+$/.test(next)) {
      setError(t('onboardingProviders.vendorCard.invalidAddress'))
      return
    }
    const bridge = getDesktopBridge()
    if (!bridge) return
    setBusy(true)
    setError('')
    try {
      bridge.modelCatalog.upsertVendor({ key: directory.vendorKey, baseUrlHint: next })
      setUrlEditing(false)
      setConnectionState(hasApiKey ? 'idle' : connectionState)
      onChanged()
    } catch (e) {
      setError(t('onboardingProviders.vendorCard.saveFailed', { message: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }, [urlDraft, directory.vendorKey, hasApiKey, connectionState, onChanged, t])

  const openPromo = React.useCallback(() => {
    if (directory.promo) window.open(directory.promo.url, '_blank', 'noopener')
  }, [directory.promo])

  return (
    <FoldableModelCard
      glyph={
        directory.logo ? <img src={directory.logo} alt="" className="w-full h-full object-contain" /> : directory.glyph
      }
      glyphTone={directory.logo ? 'logo' : 'ink'}
      name={vendorName}
      subtitle={accessDenied ? t('onboardingProviders.vendorCard.runninghubAccessDeniedTitle') : connected ? t(`onboardingProviders.vendorCard.${directory.vendorKey === 'runninghub' ? accessAllowed ? 'runninghubModelsEligible' : 'modelsCatalogued' : 'modelsAvailable'}`, { count: total }) : directory.tagline}
      status={connected && (elevenCli || connectionState === 'verified') ? 'ok' : 'todo'}
      statusLabel={
        !connected
          ? undefined
          : elevenCli ? t('settings.eleven.title')
          : accessDenied ? t('onboardingProviders.vendorCard.runninghubAccessDeniedTitle') : accessAllowed ? t('onboardingProviders.vendorCard.runninghubAccessChecked') : connectionState === 'testing'
            ? t('onboardingProviders.vendorCard.connectionTesting')
            : connectionState === 'verified'
              ? t('onboardingProviders.vendorCard.connectionVerified')
              : directory.connectionTest === 'models'
                ? t('onboardingProviders.vendorCard.connectionUntested')
                : t('onboardingProviders.vendorCard.connectionTestUnavailable')
      }
      badge={
        !connected && directory.recommended ? (
          <span className="text-micro font-semibold text-oxlyc-accent bg-oxlyc-accent-soft rounded-full px-2 py-[2px] whitespace-nowrap">
            {t('onboardingProviders.vendorCard.recommended')}
          </span>
        ) : undefined
      }
      defaultExpanded={false}
    >
      {isEleven && <ElevenConnectionPanel onChanged={() => { setError(''); onChanged() }} disabled={saving} />}
      {/* key 区 */}
      {editing ? (
        <div className="flex flex-col gap-2">
          {isMulti ? (
            // 多段凭证：每段一个标注好的独立框，别让用户自己拼（D1）。
            <div className="flex flex-col gap-2.5">
              {fields.map((field) => (
                <div key={field.key} className="flex flex-col gap-1">
                  <label
                    htmlFor={`${directory.vendorKey}-${field.key}`}
                    className="text-caption font-medium text-oxlyc-ink-80"
                  >
                    {field.label}
                  </label>
                  <input
                    id={`${directory.vendorKey}-${field.key}`}
                    type={field.secret ? 'password' : 'text'}
                    aria-label={`${vendorName} ${field.label}`}
                    placeholder={field.placeholder}
                    value={drafts[field.key] ?? ''}
                    onChange={(e) => setDraft(field.key, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleUnlock()
                    }}
                    disabled={busy}
                    className={cn(
                      'h-8 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5',
                      'text-body-sm text-oxlyc-ink placeholder:text-oxlyc-ink-40',
                      'outline-none focus:border-oxlyc-accent',
                    )}
                  />
                  {field.hint ? <div className="text-micro text-oxlyc-ink-40">{field.hint}</div> : null}
                </div>
              ))}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={busy}
                  className={cn(
                    'shrink-0 h-8 px-3 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper',
                    'text-body-sm font-semibold inline-flex items-center gap-1.5',
                    'hover:bg-oxlyc-accent disabled:opacity-50 disabled:cursor-not-allowed',
                  )}
                >
                  <IconKey size={14} stroke={1.6} />
                  {t('onboardingProviders.vendorCard.unlock')}
                </button>
                {hasApiKey ? (
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    disabled={busy}
                    className="text-caption text-oxlyc-ink-40 hover:text-oxlyc-ink-60"
                  >
                    {t('common.cancel')}
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            // 单段凭证：输入框 + 解锁按钮同排（绝大多数家）。
            <>
              <div className="flex gap-2">
                <input
                  type={fields[0].secret ? 'password' : 'text'}
                  aria-label={t('onboardingProviders.vendorCard.apiKeyAria', { name: vendorName })}
                  placeholder={fields[0].placeholder}
                  value={drafts[fields[0].key] ?? ''}
                  onChange={(e) => setDraft(fields[0].key, e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleUnlock()
                  }}
                  disabled={busy}
                  className={cn(
                    'flex-1 min-w-0 h-8 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5',
                    'text-body-sm text-oxlyc-ink placeholder:text-oxlyc-ink-40',
                    'outline-none focus:border-oxlyc-accent',
                  )}
                />
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={busy}
                  className={cn(
                    'shrink-0 h-8 px-3 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper',
                    'text-body-sm font-semibold inline-flex items-center gap-1.5',
                    'hover:bg-oxlyc-accent disabled:opacity-50 disabled:cursor-not-allowed',
                  )}
                >
                  <IconKey size={14} stroke={1.6} />
                  {t('onboardingProviders.vendorCard.unlock')}
                </button>
              </div>
              {hasApiKey ? (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  disabled={busy}
                  className="self-start text-caption text-oxlyc-ink-40 hover:text-oxlyc-ink-60"
                >
                  {t('common.cancel')}
                </button>
              ) : null}
            </>
          )}
          <div className="text-caption text-oxlyc-ink-40">
            {directory.credentialHint ?? t('onboardingProviders.vendorCard.credentialHint')}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-oxlyc-ink-60">{t('onboardingProviders.vendorCard.credentialSaved')}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditing(true)}
              disabled={busy}
              className="text-caption text-oxlyc-ink-60 border border-oxlyc-line rounded-full px-2.5 py-[3px] hover:border-oxlyc-ink-20"
            >
              {t('onboardingProviders.vendorCard.replace')}
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={busy}
              className="text-caption text-oxlyc-ink-40 px-1 hover:text-workbench-danger"
            >
              {isEleven ? t('settings.eleven.removeKey') : t('onboardingProviders.vendorCard.disconnect')}
            </button>
          </div>
        </div>
      )}

      {error ? <div className="text-caption text-workbench-danger">{error}</div> : null}

      {urlEditing ? (
        <div className="flex gap-2">
          <input
            type="text"
            aria-label={t('onboardingProviders.vendorCard.addressAria', { name: vendorName })}
            placeholder={t('onboardingProviders.vendorCard.addressPlaceholder')}
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveBaseUrl()
              if (e.key === 'Escape') {
                setUrlEditing(false)
                setError('')
              }
            }}
            disabled={busy}
            autoFocus
            className={cn(
              'flex-1 min-w-0 h-8 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5',
              'text-body-sm text-oxlyc-ink placeholder:text-oxlyc-ink-40',
              'outline-none focus:border-oxlyc-accent',
            )}
          />
          <button
            type="button"
            onClick={handleSaveBaseUrl}
            disabled={busy}
            className={cn(
              'shrink-0 h-8 px-3 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper',
              'text-body-sm font-semibold',
              'hover:bg-oxlyc-accent disabled:opacity-50 disabled:cursor-not-allowed',
            )}
          >
            {t('onboardingProviders.vendorCard.save')}
          </button>
          <button
            type="button"
            onClick={() => {
              setUrlEditing(false)
              setError('')
            }}
            disabled={busy}
            className="shrink-0 text-caption text-oxlyc-ink-40 hover:text-oxlyc-ink-60"
          >
            {t('common.cancel')}
          </button>
        </div>
      ) : baseUrl ? (
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-caption text-oxlyc-ink-30 truncate">
            {t('onboardingProviders.vendorCard.address', { address: baseUrl })}
          </span>
          <button
            type="button"
            aria-label={t('onboardingProviders.vendorCard.editAddressAria', { name: vendorName })}
            onClick={() => {
              setUrlDraft(baseUrl)
              setUrlEditing(true)
            }}
            disabled={busy}
            className="shrink-0 p-0.5 text-oxlyc-ink-30 hover:text-oxlyc-ink-60"
          >
            <IconPencil size={13} stroke={1.6} />
          </button>
        </div>
      ) : null}

      {connected && (directory.connectionTest === 'models' || directory.modelDiscovery === 'catalog' || isEleven) && (
        <VendorModelDiscovery key={elevenCli} vendorKey={directory.vendorKey} vendorName={vendorName} onChanged={onChanged} disabled={busy} />
      )}
      {hasApiKey && directory.modelRefreshUnavailable && <p className="text-caption text-oxlyc-ink-40">
        {t(`onboardingProviders.vendorCard.refreshUnavailable.${directory.modelRefreshUnavailable}`)}
      </p>}
      {hasApiKey && directory.vendorKey === 'runninghub' && <div className="flex flex-col gap-2" data-runninghub-refresh>
        <button type="button" onClick={() => void modelRefresh.refresh()} disabled={modelRefresh.busy || busy}
          className="self-start inline-flex items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line px-3 py-1.5 text-caption text-oxlyc-ink-80 hover:border-oxlyc-accent disabled:opacity-50">
          <IconRefresh size={14} className={modelRefresh.busy ? 'animate-spin' : undefined} />
          {t(`onboardingProviders.vendorCard.${modelRefresh.busy ? 'refreshingModels' : 'refreshModels'}`)}
        </button>
        {!accessDenied && <p className="text-caption text-oxlyc-ink-40">{t('onboardingProviders.vendorCard.runninghubRefreshHint')}</p>}
        {modelRefresh.message && !(accessDenied && isRunningHubStandardAccessDenied(modelRefresh.message)) && <p role="status" className={cn('text-caption', modelRefresh.failed ? 'text-workbench-danger' : 'text-oxlyc-ink-60')}>{modelRefresh.message}</p>}
      </div>}
      {accessDenied && <p role="status" className="text-caption text-workbench-danger">{t('onboardingProviders.vendorCard.runninghubAccessDeniedHint')}</p>}
      <ModelChipGroups models={visibleModels} connected={connected} onToggle={connected ? onToggleModel : undefined} onToggleMany={connected ? onToggleModels : undefined} />

      {/* 推广位：移到 body 末尾，折叠态不显（减噪）；软话术、不营销 */}
      {directory.promo ? (
        <div className="flex items-center gap-2 border-t border-oxlyc-line-soft pt-3">
          <span className="flex-1 min-w-0 text-caption text-oxlyc-ink-40 leading-snug">{directory.promo.text}</span>
          <button
            type="button"
            onClick={openPromo}
            className="shrink-0 inline-flex items-center gap-1 text-caption text-oxlyc-ink-60 hover:text-oxlyc-accent"
          >
            {directory.promo.ctaLabel}
            <IconExternalLink size={13} stroke={1.6} />
          </button>
        </div>
      ) : null}
    </FoldableModelCard>
  )
}
