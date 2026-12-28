/**
 * 模型设置面板内容（已接入 / 可接入 分层 + 方案2 分组折叠 + 自适应默认，见
 * docs/archive/plan/2026-06-25-model-onboarding-connected-available-split.md）。
 *
 * 从上到下：
 *  - 顶部「你现在已经能生成」能力概览条（图/视频/文本/配音，由已连通供应商的模型 kind 派生，effect-first）
 *  - 【已接入】跨类扁平排你接好的家（连通 vendor / 其他自定义模型 / 即梦已登录 / 编程助手已接）；无已接入项则整段不显
 *  - 【可接入】保留原分组（接入生成模型 / 有即梦会员？/ 接入编程助手），每组是带数量的折叠组（AvailableGroup）；
 *    自适应默认：有已接入 → 各组收起；零已接入的新用户 → 首组「接入生成模型」自动展开
 *
 * 连接状态单一来源（plan §4.1）：vendor.hasApiKey 本就在父组件；即梦/编程助手的连接状态由父组件统一 fetch
 * 后下传给受控卡（DreaminaMemberCard / ConnectAssistantCard），变更经 onChanged 冒泡回来重查 + 重新分桶。
 * 目录通过异步快照读取；保留 catalog 数据结构与各供应商名单。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconStack2, IconChevronRight, IconPlus, IconPhoto, IconVideo, IconMessageCircle, IconMusic, IconTrash, IconRefresh } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { lazyWithChunkBoundary } from '../chunkBoundary'
import { FoldableModelCard } from './FoldableModelCard'
import { ModelServiceExplorer, type ModelServiceEntry } from './ModelServiceExplorer'
import { VendorOnboardCard } from './VendorOnboardCard'
import { AvailableGroup } from './AvailableGroup'
import { type ChipModel } from './ModelChipGroups'
import { ModelEnableEditor } from './ModelEnableEditor'
import { useModelEnabledChanges } from './useModelEnabledChanges'
import { CustomVendorManage } from './CustomVendorManage'
import type { CustomCallTarget } from './CustomCallEditor'
import { consumePendingCustomCallIntent } from './customCallIntent'
import { confirmAndDeleteVendor } from './vendorDeleteAction'
import { ConnectAssistantCard, type McpInfo } from './ConnectAssistantCard'
import { DreaminaMemberCard, type DreaminaStatus } from './DreaminaMemberCard'
import { LibtvCard, type LibtvStatus } from './LibtvCard'
import { SixhomeCard, type SixhomeStatus } from './SixhomeCard'
import { LibtvMcpCard } from './LibtvMcpCard'
import { ComfyuiLocalCard, COMFYUI_VENDOR_KEY } from './ComfyuiLocalCard'
import { AddComfyuiInstanceButton } from './AddComfyuiInstanceButton'
import { isComfyuiVendorKey } from '../../workbench/generationCanvas/runner/comfyuiTaskControl'
import { NetworkSection } from './NetworkSection'
import { adapterProviderState } from './adapterVerificationViewModel'
import { CODEX_LOCAL_VENDOR_KEY } from './codexLocalProvider'
import { isNativeMediaVendor } from '../../desktop/nativeMediaBridgeTypes'
import { TAPNOW_VENDOR } from '../../../electron/catalog/tapnowCatalog'
import { UPDREAM_VENDOR_SEED } from '../../../electron/catalog/updreamCatalog'
import { CodexLocalImageCard } from './CodexLocalImageCard'
import { KNOWN_VENDORS, isKnownVendor } from '../../config/knownVendors'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/useModelOptions'
import { alertDialog, confirmDialog } from '../../design'
import { isCatalogVendorConnected } from '../../../electron/shared/catalogVendorConnection'

const OnboardingWizard = lazyWithChunkBoundary('模型接入向导', () => import('./OnboardingWizard').then(m => ({ default: m.OnboardingWizard })))
const CustomCallEditor = lazyWithChunkBoundary('自定义调用', () => import('./CustomCallEditor').then(m => ({ default: m.CustomCallEditor })))

type VendorMeta = {
  key: string
  name: string
  hasApiKey: boolean
  elevenCli?: 'connected' | 'disconnected'
  baseUrl: string
  enabled: boolean
  authType: string
}

function vendorReady(meta: VendorMeta) {
  return meta.key === 'elevenlabs' ? isCatalogVendorConnected(meta) : meta.hasApiKey
}

// 能力概览：四类产物 → 图标/文案。covered 由已连通供应商的模型 kind 派生（derive 不 hardcode）。
// labelKey 指向 onboardingProviders.drawer.kind.*，在渲染时用 t() 取文案。
const KIND_CAPS = [
  { kind: 'image', labelKey: 'onboardingProviders.drawer.kind.image', Icon: IconPhoto },
  { kind: 'video', labelKey: 'onboardingProviders.drawer.kind.video', Icon: IconVideo },
  { kind: 'text', labelKey: 'onboardingProviders.drawer.kind.text', Icon: IconMessageCircle },
  { kind: 'audio', labelKey: 'onboardingProviders.drawer.kind.audio', Icon: IconMusic },
] as const

// Issue #42:后台桥（preload 注入的 window.oxlycDesktop）偶发未就绪时，别把用户永久卡在「加载中…」。
// 有界重试（总窗口 ≈ 5×400ms = 2s，覆盖启动竞态），仍拿不到才判真故障、给可操作错误态。
const MAX_BRIDGE_RETRIES = 5
const BRIDGE_RETRY_MS = 400

export function OnboardingDrawer({ includeLibtv = true, presentation = 'drawer' }: { includeLibtv?: boolean; presentation?: 'drawer' | 'settings' } = {}): React.JSX.Element {
  const { t } = useTranslation()
  const [wizardOpen, setWizardOpen] = React.useState(false)
  const [wizardPreset, setWizardPreset] = React.useState<string | undefined>(undefined)
  const openWizard = React.useCallback((preset?: string) => { setWizardPreset(preset); setWizardOpen(true) }, [])
  const [catalogModels, setModels] = React.useState<ChipModel[]>([])
  const { models, setEnabled: handleSetEnabled } = useModelEnabledChanges(catalogModels, setModels, error => {
    void alertDialog({ title: t('onboardingProviders.drawer.operationFailed'), message: error instanceof Error ? error.message : String(error) })
  })
  const handleToggleModel = React.useCallback((model: ChipModel, enabled: boolean) => handleSetEnabled([model], enabled), [handleSetEnabled])
  const [mappings, setMappings] = React.useState<Array<Record<string, unknown>>>([])
  const [vendorMeta, setVendorMeta] = React.useState<Map<string, VendorMeta>>(new Map())
  // 自定义调用：脚本正文表 + 编辑器目标（null=关）。
  const [customCallScripts, setCustomCallScripts] = React.useState<Map<string, string>>(new Map())
  const [customCallTarget, setCustomCallTarget] = React.useState<CustomCallTarget | null>(null)
  // 即梦 / 编程助手的连接状态上提到父组件（单一来源，plan §4.1）。null = 不可用/加载中（卡不显）。
  const [dreaminaStatus, setDreaminaStatus] = React.useState<DreaminaStatus | null>(null)
  const [libtvStatus, setLibtvStatus] = React.useState<LibtvStatus | null>(null)
  // 6home（create.6home.cn）：账号密码登录 + 连接方式（纯 HTTP / 浏览器驱动）。null = 不可用/加载中（卡不显）。
  const [sixhomeStatus, setSixhomeStatus] = React.useState<SixhomeStatus | null>(null)
  const [mcpInfo, setMcpInfo] = React.useState<McpInfo | null>(null)
  // 目录数据就绪标志：分组折叠的「自适应默认」依赖 hasConnected，必须等目录异步加载完再挂
  // AvailableGroup，否则它在首帧空态（hasConnected=false）就把默认展开态固定下来（plan §4.3 mount-before-load）。
  const [loaded, setLoaded] = React.useState(false)
  // Issue #42:后台桥缺失（多为启动竞态/多窗口 preload 未挂）→ 有界重试；仍无则给可操作错误态，不无限「加载中…」。
  const [bridgeMissing, setBridgeMissing] = React.useState(false)
  const [loadError, setLoadError] = React.useState('')
  const bridgeRetries = React.useRef(0)
  const [version, setVersion] = React.useState(0) // bump to refetch

  React.useEffect(() => {
    const bridge = getDesktopBridge()
    if (!bridge) {
      if (bridgeRetries.current < MAX_BRIDGE_RETRIES) {
        bridgeRetries.current += 1
        const t = setTimeout(() => setVersion((v) => v + 1), BRIDGE_RETRY_MS)
        return () => clearTimeout(t)
      }
      setBridgeMissing(true)
      setLoaded(true) // 结束加载态，交给错误态渲染（下面 bridgeMissing 分支）。
      return
    }
    bridgeRetries.current = 0
    setBridgeMissing(false)
    let alive = true
    const events = new AbortController()
    setLoadError('')
    const catalog = bridge.modelCatalog
    // Start independent reads together. No synchronous IPC on the entry path.
    const snapshot = catalog.settingsSnapshot?.() ?? Promise.reject(new Error(t('settings.ai.load.restart')))
    void bridge.capability?.mcpInfoAsync?.().then(info => { if (alive) setMcpInfo(info) }).catch(() => { if (alive) setMcpInfo(null) })
    const reconcileSession = async (key: string, connected: boolean, apiKey: string): Promise<void> => {
      const data = await snapshot
      if (!alive) return
      const vendor = data.vendors.find(v => (v as Record<string, unknown>).key === key) as Record<string, unknown> | undefined
      if (Boolean(vendor?.hasApiKey) === connected) return
      if (connected) {
        if (!catalog.upsertVendorApiKeyAsync) return
        await catalog.upsertVendorApiKeyAsync(key, { apiKey, enabled: true })
      } else {
        if (!catalog.clearVendorApiKeyAsync) return
        await catalog.clearVendorApiKeyAsync(key)
      }
      if (alive) {
        setVendorMeta(current => {
          const next = new Map(current)
          const meta = next.get(key)
          if (meta) next.set(key, { ...meta, hasApiKey: connected })
          return next
        })
        notifyModelOptionsRefresh('all')
      }
    }
    if (bridge.dreamina) {
      void bridge.dreamina.status().then(async status => {
        if (!alive) return
        setDreaminaStatus(status as DreaminaStatus)
        await reconcileSession('dreamina', status.installed && status.loggedIn, 'dreamina-session')
      }).catch(() => { if (alive) setDreaminaStatus(null) })
    } else setDreaminaStatus(null)
    if (includeLibtv && bridge.libtv) {
      void bridge.libtv.status().then(async status => {
        if (!alive) return
        if (status.connectionState !== 'unavailable') await reconcileSession('libtv-live', Boolean(status.loggedIn), 'libtv-session')
        if (alive) setLibtvStatus(status as LibtvStatus)
      }).catch(() => { if (alive) setLibtvStatus(null) })
    } else setLibtvStatus(null)
    // 6home：登录态在本地持久分区里；catalog 侧靠哨兵 apiKey 门控模型是否显示（authType=none）。
    if (bridge.sixhome) {
      const checkSixhome = () => void bridge.sixhome?.status().then(status => {
        if (status.catalogChanged) notifyModelOptionsRefresh('all')
        if (alive) setSixhomeStatus(status)
      }).catch(() => {
        if (alive) setSixhomeStatus(current => ({
          mode: current?.mode ?? 'http', hasCredentials: !!current?.hasCredentials, loggedIn: false, connectionState: 'unavailable',
        }))
      })
      checkSixhome()
      window.addEventListener('online', checkSixhome, { signal: events.signal })
    } else setSixhomeStatus(null)
    void snapshot.then(data => {
      if (!alive) return
      const ms = (data.models as Array<Record<string, unknown>>).filter(model => includeLibtv || model.vendorKey !== 'libtv-live')
      const vs = data.vendors as Array<Record<string, unknown>>
      const maps = data.mappings as Array<Record<string, unknown>>
      const metaMap = new Map<string, VendorMeta>()
      for (const v of vs) {
        metaMap.set(String(v.key), {
          key: String(v.key),
          name: String(v.name || v.key),
          hasApiKey: Boolean(v.hasApiKey),
          elevenCli: v.key === 'elevenlabs' && (v.elevenCli === 'connected' || v.elevenCli === 'disconnected') ? v.elevenCli : undefined,
          baseUrl: String(v.baseUrlHint || ''),
          enabled: v.enabled !== false,
          authType: String(v.authType || ''),
        })
      }
      const rows: ChipModel[] = ms.map((m) => ({
        modelKey: String(m.modelKey),
        vendorKey: String(m.vendorKey),
        labelZh: String(m.labelZh || m.modelKey),
        kind: m.kind as ChipModel['kind'],
        // enabled 缺省视为 true（老快照/DTO 未带时不误停用）。
        enabled: m.enabled !== false,
        meta: m.meta,
        hasCustomCall: Boolean((m.customCall as { script?: unknown } | undefined)?.script),
      }))
      // 自定义调用脚本正文（编辑器回填用）；行上只带 hasCustomCall 布尔，正文单独成表不肥 ChipModel。
      const scripts = new Map<string, string>()
      for (const m of ms) {
        const script = (m.customCall as { script?: unknown } | undefined)?.script
        if (typeof script === 'string' && script.trim()) scripts.set(`${String(m.vendorKey)}/${String(m.modelKey)}`, script)
      }
      setCustomCallScripts(scripts)
      setVendorMeta(metaMap)
      setModels(rows)
      setMappings(maps.filter(m => isComfyuiVendorKey(String(m.vendorKey))))
      setLoaded(true)
    }).catch((error: unknown) => {
      if (!alive) return
      setLoadError(error instanceof Error ? error.message : String(error))
      setLoaded(true)
    })
    return () => { alive = false; events.abort() }
  }, [version, t, includeLibtv])

  // 自定义调用编辑器（从模型行或报错卡进入；编辑器是全局弹窗，不依赖卡展开态）。
  const openCustomCall = React.useCallback(
    (vendorKey: string, modelKey: string) => {
      setCustomCallTarget({
        vendorKey,
        modelKey,
        label: models.find((m) => m.vendorKey === vendorKey && m.modelKey === modelKey)?.labelZh || modelKey,
        script: customCallScripts.get(`${vendorKey}/${modelKey}`) || '',
      })
    },
    [models, customCallScripts],
  )

  // 报错卡跳转意图：挂载后（数据就绪）消费一次；抽屉已开着时再点报错卡 → 事件再消费。
  React.useEffect(() => {
    if (!loaded) return
    const consume = () => {
      const intent = consumePendingCustomCallIntent()
      if (intent) openCustomCall(intent.vendorKey, intent.modelKey)
    }
    consume()
    window.addEventListener('oxlyc-open-model-catalog', consume)
    return () => window.removeEventListener('oxlyc-open-model-catalog', consume)
  }, [loaded, openCustomCall])

  // Issue #42:错误态「重新加载」——清零重试计数，重新走一遍取桥流程。
  const reloadFromError = React.useCallback(() => {
    bridgeRetries.current = 0
    setBridgeMissing(false)
    setLoadError('')
    setLoaded(false)
    setVersion((v) => v + 1)
  }, [])

  const refresh = React.useCallback(() => {
    notifyModelOptionsRefresh('all')
    setVersion((v) => v + 1)
    // 广播目录变更：库页缺模型状态条/弱入口靠它即时重查（单一信号源）。
    window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
  }, [])

  React.useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail?.reason === 'runninghub-key-denied') setVersion(value => value + 1)
    }
    window.addEventListener('oxlyc-model-catalog-changed', changed)
    return () => window.removeEventListener('oxlyc-model-catalog-changed', changed)
  }, [])

  // 单删=1 行；批删=多行。一次确认框 + 一次 deleteModels（合成单次 read/write）+ 一次 refresh。
  const handleDelete = React.useCallback(async (rows: ChipModel[]) => {
    const bridge = getDesktopBridge()
    if (!bridge || rows.length === 0) return
    const single = rows.length === 1
    const ok = await confirmDialog({
      title: single ? t('onboardingProviders.drawer.deleteModel') : t('onboardingProviders.drawer.deleteModels', { count: rows.length }),
      message: single
        ? t('onboardingProviders.drawer.deleteSingleMessage', { name: rows[0].labelZh })
        : t('onboardingProviders.drawer.deleteMultipleMessage', { count: rows.length }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!ok) return
    try {
      bridge.modelCatalog.deleteModels(rows.map((r) => ({ vendorKey: r.vendorKey, modelKey: r.modelKey })))
      refresh()
    } catch (e) {
      void alertDialog({ title: t('onboardingProviders.drawer.deleteFailed'), message: e instanceof Error ? e.message : String(e) })
    }
  }, [refresh, t])

  // 卡头快捷删除整家供应商（与 CustomVendorManage 的删除按钮共用 confirmAndDeleteVendor，P1）。
  const handleDeleteVendor = React.useCallback(async (vendorKey: string, vendorName: string, modelCount: number) => {
    const res = await confirmAndDeleteVendor({ vendorKey, vendorName, modelCount, onChanged: refresh })
    if (res.error) void alertDialog({ title: t('onboardingProviders.drawer.deleteFailed'), message: res.error })
  }, [refresh, t])

  // 已知供应商：catalog 里存在该 vendor 才渲染卡片。
  const knownCards = KNOWN_VENDORS
    .map((directory) => {
      const meta = vendorMeta.get(directory.vendorKey)
      if (!meta) return null
      const vendorModels = models.filter((m) => m.vendorKey === directory.vendorKey)
      return { directory, meta, vendorModels }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  // 分桶（derive，plan §4.4）：已连通 vendor 上「已接入」，未连通归「可接入」生成模型组。
  const connectedKnown = knownCards.filter((c) => vendorReady(c.meta))
  const availableKnown = knownCards.filter((c) => !vendorReady(c.meta))
  // 其他模型：用户自定义接入（有 key 才存在）→ 视为已接入。排除有专属卡的内置家：
  // 5 个 KNOWN_VENDORS + 即梦 dreamina（走 DreaminaMemberCard，其 seeded 模型不是"自定义"，
  // 否则与即梦会员卡重复且被误标"已配置"——真机走查抓到，dreamina 种了 4 个模型）。
  // 排除有专属卡/派生状态的内置家：dreamina（会员卡）+ comfyui-local（本地后端启用卡）+
  // codex-local（由「接入 AI 编程助手」里的 Codex 接入状态派生）。否则本地 provider 会落进
  // 通用「自定义中转」卡（那卡的 key/BaseURL 手填隐喻对无 key 本地后端是错的）。
  const otherModels = models.filter((m) =>
    !isKnownVendor(m.vendorKey) &&
    m.vendorKey !== 'dreamina' &&
    m.vendorKey !== 'libtv-live' &&
    !(m.vendorKey === TAPNOW_VENDOR.key && vendorMeta.get(m.vendorKey)?.baseUrl === TAPNOW_VENDOR.baseUrl) &&
    !(m.vendorKey === UPDREAM_VENDOR_SEED.key && vendorMeta.get(m.vendorKey)?.baseUrl === UPDREAM_VENDOR_SEED.baseUrlHint) &&
    m.vendorKey !== 'sixhome' &&
    !isComfyuiVendorKey(m.vendorKey) &&
    !isNativeMediaVendor(m.vendorKey),
  )

  // 本地 ComfyUI（无 key 本地后端，专属卡）：**多实例**——第一台是 comfyui-local，第 2+ 台是
  // comfyui-local-*（isComfyuiVendorKey 与主进程 isComfyuiVendor 同口径）。每台一张卡，各自的
  // enabled 决定归「已接入 / 可接入」，各自的工作流按 vendorKey 归属、互不串台。
  const comfyuiInstances = React.useMemo(
    () =>
      [...vendorMeta.entries()]
        .filter(([key]) => isComfyuiVendorKey(key))
        // 第一台恒排最前，其余按 key 稳定排序（避免 Map 顺序抖动导致卡片跳位）。
        .sort(([a], [b]) => (a === COMFYUI_VENDOR_KEY ? -1 : b === COMFYUI_VENDOR_KEY ? 1 : a.localeCompare(b)))
        .map(([key, meta]) => ({ key, meta, models: models.filter((m) => m.vendorKey === key) })),
    [vendorMeta, models],
  )
  const comfyuiConnected = comfyuiInstances.filter((i) => i.meta.enabled)
  const comfyuiAvailableList = comfyuiInstances.filter((i) => !i.meta.enabled)

  // 即梦 / 编程助手连接判定 + 可用性（卡是否该出现）。
  const dreaminaAvailable = dreaminaStatus !== null
  const dreaminaConnected = !!(dreaminaStatus?.installed && dreaminaStatus?.loggedIn)
  const libtvAvailable = includeLibtv && libtvStatus !== null
  const libtvConnected = includeLibtv && !!(libtvStatus?.installed && libtvStatus?.loggedIn)
  // 6home：登录即连通（cookie 会话 + 哨兵 apiKey 门控模型显隐）。
  const sixhomeAvailable = sixhomeStatus !== null
  const sixhomeConnected = !!sixhomeStatus?.loggedIn
  const assistantAvailable = mcpInfo !== null
  // 「已接入」= 真写了某客户端配置；仅 tokenReady（就绪未接）归「可接入」。
  const assistantConnected = !!(mcpInfo && Object.values(mcpInfo.clients).some((c) => c.installed))
  // Codex 本地生图（oxlyc 去用 Codex 出图，与上面的 MCP 方向相反）：种子存在才显卡，enabled 归用户。
  const codexImageMeta = vendorMeta.get(CODEX_LOCAL_VENDOR_KEY)
  const codexImageAvailable = codexImageMeta !== undefined
  const codexImageEnabled = codexImageMeta?.enabled === true

  const hasConnected =
    connectedKnown.length > 0 ||
    otherModels.length > 0 ||
    comfyuiConnected.length > 0 ||
    dreaminaConnected ||
    libtvConnected ||
    sixhomeConnected ||
    assistantConnected ||
    codexImageEnabled

  // 能力覆盖：某 kind 有「已连通供应商（hasApiKey）+ 已启用」的模型 = 现在就能生成（诚实，未连通不算）。
  // 计数 = 该 kind 下已启用且可用的模型数（用户 2026-07-17：能力条要显示选中的不同类型模型数量）。
  const coveredKindCounts = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const m of models) {
      if (!m.enabled) continue
      const meta = vendorMeta.get(m.vendorKey)
      if ((!meta || !vendorReady(meta)) && !(m.vendorKey === CODEX_LOCAL_VENDOR_KEY && meta?.authType === 'none' && meta.enabled)) continue
      const k = String(m.kind)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return counts
  }, [models, vendorMeta])

  // 其他（自定义中转）按 vendor 拆成每家一张卡，卡名用用户在接入时填的「来源名称」（vendorMeta.name）。
  // 根因修复：此前全塞进单张「其他模型」卡、只按 kind 分组，多家糊一起分不清哪个 key 对哪家。
  // name 字段本就存在（接入向导「来源名称」→ Vendor.name），这里只是把它显示出来、按家拆开。
  const otherVendorGroups: Array<{ vendorKey: string; name: string; models: ChipModel[] }> = []
  {
    const indexByVendor = new Map<string, number>()
    for (const m of otherModels) {
      let idx = indexByVendor.get(m.vendorKey)
      if (idx === undefined) {
        idx = otherVendorGroups.length
        indexByVendor.set(m.vendorKey, idx)
        otherVendorGroups.push({ vendorKey: m.vendorKey, name: vendorMeta.get(m.vendorKey)?.name || m.vendorKey, models: [] })
      }
      otherVendorGroups[idx].models.push(m)
    }
  }

  const renderVendorCard = (card: typeof knownCards[number]) => (
    <VendorOnboardCard
      key={card.directory.vendorKey}
      directory={card.directory}
      vendorName={card.meta.name}
      baseUrl={card.meta.baseUrl}
      hasApiKey={card.meta.hasApiKey}
      connected={vendorReady(card.meta)}
      elevenCli={card.meta.elevenCli}
      models={card.vendorModels}
      onToggleModel={handleToggleModel}
      onToggleModels={handleSetEnabled}
      onChanged={refresh}
    />
  )

  const renderOtherCard = (group: typeof otherVendorGroups[number]) => {
    const enabledN = group.models.filter((m) => m.enabled).length
    const meta = vendorMeta.get(group.vendorKey)
    const adapterCard = adapterProviderState(group.models)
    const adapterStatusLabel = adapterCard.state === 'configured'
      ? t('onboardingProviders.drawer.configured')
      : t(`onboardingProviders.adapterVerification.cardStatus.${adapterCard.state}`)
    return (
      <FoldableModelCard
        key={group.vendorKey}
        glyph={<IconStack2 size={16} stroke={1.6} />}
        glyphTone="soft"
        name={group.name}
        subtitle={t('onboardingProviders.drawer.modelsEnabled', { enabled: enabledN, total: group.models.length })}
        status={adapterCard.state === 'configured' || adapterCard.state === 'verified' ? 'ok' : 'todo'}
        statusLabel={adapterStatusLabel}
        defaultExpanded={false}
        headerAction={
          <button
            type="button"
            aria-label={t('onboardingProviders.drawer.deleteVendorAria', { name: group.name })}
            title={t('onboardingProviders.drawer.deleteVendorTitle')}
            onClick={() => void handleDeleteVendor(group.vendorKey, group.name, group.models.length)}
            className={cn(
              'grid place-items-center size-7 rounded-oxlyc-sm text-oxlyc-ink-40 transition-colors',
              'hover:bg-[var(--workbench-danger-soft)] hover:text-workbench-danger',
            )}
          >
            <IconTrash size={15} stroke={1.7} />
          </button>
        }
      >
        <ModelEnableEditor
          models={group.models}
          onToggle={handleSetEnabled}
          onDelete={handleDelete}
          onCustomCall={(row) => openCustomCall(row.vendorKey, row.modelKey)}
        />
        <CustomVendorManage
          vendorKey={group.vendorKey}
          vendorName={group.name}
          baseUrl={meta?.baseUrl ?? ''}
          hasApiKey={meta?.hasApiKey ?? true}
          authType={meta?.authType}
          modelCount={group.models.length}
          onChanged={refresh}
        />
      </FoldableModelCard>
    )
    }

  const services: ModelServiceEntry[] = [
    ...knownCards.map(card => ({ id: card.directory.vendorKey, name: card.meta.name, category: 'api' as const, configured: vendorReady(card.meta), glyph: card.directory.logo ? <img src={card.directory.logo} alt="" /> : card.directory.glyph, detail: renderVendorCard(card) })),
    ...otherVendorGroups.map(group => ({ id: group.vendorKey, name: group.name, category: 'api' as const, configured: Boolean(vendorMeta.get(group.vendorKey)?.hasApiKey), glyph: <IconStack2 size={20} />, detail: renderOtherCard(group) })),
    ...comfyuiInstances.map(inst => ({ id: inst.key, name: inst.meta.name, category: 'local' as const, configured: inst.meta.enabled, glyph: <IconStack2 size={20} />, detail: <><ComfyuiLocalCard vendorKey={inst.key} instanceName={inst.meta.name} enabled={inst.meta.enabled} baseUrl={inst.meta.baseUrl} models={inst.models} mappings={mappings} onChanged={refresh} /><AddComfyuiInstanceButton onAdded={refresh} /></> })),
    ...(codexImageAvailable ? [{ id: CODEX_LOCAL_VENDOR_KEY, name: t('onboardingProviders.drawer.localCodexImage'), category: 'local' as const, configured: codexImageEnabled, glyph: <IconPhoto size={20} />, detail: <CodexLocalImageCard enabled={codexImageEnabled} onChanged={refresh} /> }] : []),
    ...(dreaminaAvailable ? [{ id: 'dreamina', name: t('settings.connections.dreamina'), category: 'extensions' as const, configured: dreaminaConnected, glyph: <IconVideo size={20} />, detail: <DreaminaMemberCard status={dreaminaStatus} onChanged={refresh} /> }] : []),
    ...(sixhomeAvailable ? [{ id: 'sixhome', name: t('onboardingProviders.sixhome.name'), category: 'extensions' as const, configured: sixhomeConnected, glyph: <IconVideo size={20} />, detail: <SixhomeCard status={sixhomeStatus} onChanged={refresh} /> }] : []),
    ...(assistantAvailable ? [{ id: 'assistant-mcp', name: t('settings.connections.assistantTools'), category: 'extensions' as const, configured: assistantConnected, glyph: <IconMessageCircle size={20} />, detail: <ConnectAssistantCard info={mcpInfo} onChanged={refresh} /> }] : []),
  ]

  return (
    <div className={presentation === 'settings' ? 'model-catalog-settings' : 'flex flex-col'}>
      {/* 顶部能力概览：先告诉用户「你现在能生成什么」（effect-first），再谈配置。 */}
      {loaded && !loadError && !bridgeMissing ? <div className={presentation === 'settings' ? 'model-catalog-capabilities' : 'px-4 pt-3 pb-2'}>
        <div className="text-micro text-oxlyc-ink-40 mb-1.5">{t(presentation === 'settings' ? 'settings.connections.enabledModels' : 'onboardingProviders.drawer.capabilities')}</div>
        <div className="flex flex-wrap gap-1.5">
          {KIND_CAPS.map(({ kind, labelKey, Icon }) => {
            const count = coveredKindCounts.get(kind) ?? 0
            const on = count > 0
            return (
              <span
                key={kind}
                className={cn(
                  'inline-flex items-center gap-1 text-caption rounded-oxlyc-sm px-2 py-1',
                  on ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'bg-oxlyc-ink-05 text-oxlyc-ink-40',
                )}
              >
                <Icon size={13} stroke={1.7} />
                {t(labelKey)}
                {/* 数量 = 该类型下已启用且厂商已连通的模型数（用户 2026-07-17 要求）。 */}
                {on ? <span className="font-semibold tabular-nums">{count}</span> : <span className="text-oxlyc-ink-30">{t('onboardingProviders.drawer.notConnected')}</span>}
              </span>
            )
          })}
        </div>
      </div> : null}

      {/* 网络（代理）行：能力条之下、「已接入」之上。位置理由见 NetworkSection 头注释——
          面板已顶到视口高度上限，放底部就等于「用户最急的时候要滚过十几张卡才找得到」。 */}
      {presentation !== 'settings' ? <NetworkSection /> : null}

      {bridgeMissing || loadError ? (
        <div role="alert" className="px-4 py-6 flex flex-col items-start gap-2">
          <div className="text-body-sm font-semibold text-oxlyc-ink">{t(bridgeMissing ? 'onboardingProviders.drawer.bridgeMissingTitle' : 'settings.ai.load.failed')}</div>
          <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
            {bridgeMissing ? t('onboardingProviders.drawer.bridgeMissingBody') : loadError}
          </div>
          <button
            type="button"
            onClick={reloadFromError}
            className={cn(
              'mt-1 inline-flex items-center gap-1.5 h-8 px-3 rounded-oxlyc-sm',
              'bg-oxlyc-ink text-oxlyc-paper text-caption font-semibold hover:bg-oxlyc-accent',
            )}
          >
            <IconRefresh size={14} stroke={1.8} />{t('common.reload')}
          </button>
        </div>
      ) : !loaded ? (
        <div role="status" className="px-4 py-6 text-caption text-oxlyc-ink-40">{t('onboardingProviders.drawer.loading')}</div>
      ) : presentation === 'settings' ? <ModelServiceExplorer entries={services} onAdd={() => openWizard(undefined)} /> : (
      <div className="px-3 pb-3 pt-1 flex flex-col gap-2">
        {/* ── 已接入：你接好的家浮顶，一眼可见（无已接入项则整段不显）── */}
        {hasConnected ? (
          <>
            <div className="text-micro font-semibold text-oxlyc-ink-40 pt-1 px-0.5">{t('onboardingProviders.drawer.connected')}</div>
            {connectedKnown.map(renderVendorCard)}
            {otherVendorGroups.map(renderOtherCard)}
            {comfyuiConnected.map((inst) => (
              <ComfyuiLocalCard
                key={inst.key}
                vendorKey={inst.key}
                instanceName={inst.meta.name}
                enabled
                baseUrl={inst.meta.baseUrl}
                models={inst.models}
                mappings={mappings}
                onChanged={refresh}
              />
            ))}
            {comfyuiConnected.length > 0 ? <AddComfyuiInstanceButton onAdded={refresh} /> : null}
            {dreaminaAvailable && dreaminaConnected ? (
              <DreaminaMemberCard status={dreaminaStatus} onChanged={refresh} />
            ) : null}
            {libtvAvailable && libtvConnected ? (
              <LibtvCard status={libtvStatus} onChanged={refresh} />
            ) : null}
            {sixhomeAvailable && sixhomeConnected ? (
              <SixhomeCard status={sixhomeStatus} onChanged={refresh} />
            ) : null}
            {assistantAvailable && assistantConnected ? (
              <ConnectAssistantCard info={mcpInfo} onChanged={refresh} />
            ) : null}
            {codexImageAvailable && codexImageEnabled ? (
              <CodexLocalImageCard enabled onChanged={refresh} />
            ) : null}
          </>
        ) : null}

        {/* ── 可接入：保留原分组，每组折叠 + 数量；首组自适应默认展开（无已接入时）── */}
        <div className="text-micro font-semibold text-oxlyc-ink-40 pt-2 px-0.5">{t('onboardingProviders.drawer.available')}</div>

        <AvailableGroup title={t('onboardingProviders.drawer.connectGenerationModels')} count={availableKnown.length} defaultExpanded={!hasConnected}>
          {availableKnown.map(renderVendorCard)}
          <button
            type="button"
            onClick={() => openWizard(undefined)}
            className={cn(
              'group flex items-center gap-2.5 px-3 h-11 w-full text-left mt-0.5',
              'bg-oxlyc-ink text-oxlyc-paper rounded-oxlyc text-body-sm font-semibold',
              'hover:bg-oxlyc-accent transition-colors duration-[var(--oxlyc-transition-fast)]',
            )}
          >
            <IconPlus size={16} stroke={1.9} />
            <span className="flex-1 min-w-0">{t('onboardingProviders.drawer.addModel')}</span>
            <IconChevronRight size={15} className="shrink-0 opacity-60" />
          </button>
          <div className="text-micro text-oxlyc-ink-40 px-1 -mt-0.5">{t('onboardingProviders.drawer.addModelHint')}</div>
        </AvailableGroup>

        {comfyuiAvailableList.length > 0 ? (
          <AvailableGroup title={t('onboardingProviders.drawer.localComfyui')} count={comfyuiAvailableList.length} defaultExpanded={false}>
            {comfyuiAvailableList.map((inst) => (
              <ComfyuiLocalCard
                key={inst.key}
                vendorKey={inst.key}
                instanceName={inst.meta.name}
                enabled={false}
                baseUrl={inst.meta.baseUrl}
                models={inst.models}
                mappings={mappings}
                onChanged={refresh}
              />
            ))}
          </AvailableGroup>
        ) : null}

        {dreaminaAvailable && !dreaminaConnected ? (
          <AvailableGroup title={t('onboardingProviders.drawer.dreaminaMember')} count={1} defaultExpanded={false}>
            <DreaminaMemberCard status={dreaminaStatus} onChanged={refresh} />
          </AvailableGroup>
        ) : null}

        {libtvAvailable && !libtvConnected ? (
          <AvailableGroup title={t('onboardingProviders.drawer.libtv')} count={1} defaultExpanded={false}>
            <LibtvCard status={libtvStatus} onChanged={refresh} />
          </AvailableGroup>
        ) : null}

        {sixhomeAvailable && !sixhomeConnected ? (
          <AvailableGroup title={t('onboardingProviders.drawer.sixhome')} count={1} defaultExpanded={false}>
            <SixhomeCard status={sixhomeStatus} onChanged={refresh} />
          </AvailableGroup>
        ) : null}

        {includeLibtv ? <LibtvMcpCard /> : null}

        {assistantAvailable && !assistantConnected ? (
          <AvailableGroup title={t('onboardingProviders.drawer.connectAssistant')} count={1} defaultExpanded={false}>
            <ConnectAssistantCard info={mcpInfo} onChanged={refresh} />
          </AvailableGroup>
        ) : null}

        {codexImageAvailable && !codexImageEnabled ? (
          <AvailableGroup title={t('onboardingProviders.drawer.localCodexImage')} count={1} defaultExpanded={false}>
            <CodexLocalImageCard enabled={false} onChanged={refresh} />
          </AvailableGroup>
        ) : null}
      </div>
      )}

      {presentation === 'settings' ? <details className="connection-network"><summary>{t('settings.connections.network')}</summary><NetworkSection /></details> : null}
      <React.Suspense fallback={null}>
      {wizardOpen ? <OnboardingWizard
        opened={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCommitted={refresh}
        initialPreset={wizardPreset}
      /> : null}
      {customCallTarget ? <CustomCallEditor target={customCallTarget} onClose={() => setCustomCallTarget(null)} onSaved={refresh} /> : null}
      </React.Suspense>
    </div>
  )
}
