/**
 * ComfyUI 接入卡（无鉴权后端的「启用开关」，用户拍板形状②）。地址可填本机（默认 127.0.0.1:8188）
 * 或云平台 ComfyUI（cnb.cool、cloudstudio.net 等，Issue #43）——同一张卡、同一条「接入地址」，
 * 云端只是把地址改成云平台给的 URL，不另起并行卡（本地/云端走同一无鉴权 transport）。
 *
 * ComfyUI 是无 key 的服务，oxlyc 生成门槛本就「authType:'none' + vendor.enabled 即可执行」（不要 key），
 * 故接入 = 把种子 vendor（默认 enabled:false，防污染 99% 不用本地的人）翻成 enabled:true。启用时先探
 * /system_stats 报是否连上（effect-first：当场告诉用户通没通，别等生成才失败）；探测是建议性的，不阻断启用
 * （可先启用、再起 ComfyUI）。地址可改（有人跑在别的端口/主机）。
 *
 * 特殊卡（不走通用自定义供应商卡 CustomVendorManage）：那张卡假设有 key + BaseURL 手填，对无 key 本地后端
 * 是错的隐喻；本地后端要的是「启用/停用 + 健康状态」，同即梦会员卡一样各有专属卡（非并行版）。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconServerBolt, IconPlugConnected, IconCircleCheck, IconAlertTriangle, IconPhoto, IconMovie, IconRefresh, IconExternalLink, IconCheck, IconTrash, IconPencil } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../toast'
import { alertDialog, confirmDialog } from '../../design'
import { FoldableModelCard } from './FoldableModelCard'
import { ComfyuiWorkflowImportPanel } from './ComfyuiWorkflowImportPanel'
import { ComfyuiPresetSection } from './ComfyuiPresetSection'
import { ComfyuiTemplateLibrary } from './ComfyuiTemplateLibrary'

/** 与后端 comfyuiLocal.ts 的 vendor key 对齐（稳定契约）。 */
export const COMFYUI_VENDOR_KEY = 'comfyui-local'
const BUILTIN_COMFYUI_TXT2IMG_MODEL_KEY = 'comfyui-txt2img'

type ComfyuiHealth = { ok: true; summary: string; version?: string } | { ok: false; error: string }

type ComfyuiLocalCardProps = {
  /** 多实例：这张卡是哪一台（第一台=comfyui-local，第 2+ 台=comfyui-local-*）。缺省第一台。 */
  vendorKey?: string
  /** 这台的显示名（vendor.name）——卡头显示它，用户靠名字认机器。 */
  instanceName?: string
  /** vendor.enabled（父组件从 listVendors 下传，单一来源）。 */
  enabled: boolean
  /** vendor.baseUrlHint（缺省回落默认端口）。 */
  baseUrl: string
  /** 该 vendor 的模型（内置一个「本地·文生图」）。 */
  models: Array<{ modelKey: string; labelZh: string; kind?: string; enabled: boolean; meta?: unknown }>
  /** ComfyUI workflow mapping；旧导入没有 meta 草稿时，用 mapping 里的模板图回填编辑入口。 */
  mappings?: Array<{ vendorKey?: string; modelKey?: string; create?: unknown }>
  /** 启用/停用/改地址后冒泡，父组件重查 + 重新分桶。 */
  onChanged: () => void
}

type WorkflowBinding = {
  promptNodeId?: string; promptInputKey?: string
  firstFrameNodeId?: string; firstFrameInputKey?: string
  lastFrameNodeId?: string; lastFrameInputKey?: string
  outputNodeId?: string; outputKind?: 'image' | 'video'
  numeric: Array<{ nodeId: string; inputKey: string; paramKey: string; label: string; default: number }>
}
type WorkflowDraft = { text: string; binding?: WorkflowBinding }

function readWorkflowDraft(meta: unknown): WorkflowDraft | null {
  if (!meta || typeof meta !== 'object') return null
  const draft = (meta as { comfyWorkflowImport?: unknown }).comfyWorkflowImport
  if (!draft || typeof draft !== 'object') return null
  const text = (draft as { text?: unknown }).text
  const binding = (draft as { binding?: unknown }).binding
  if (typeof text !== 'string' || !binding || typeof binding !== 'object') return null
  const numeric = (binding as { numeric?: unknown }).numeric
  if (!Array.isArray(numeric)) return null
  return { text, binding: binding as WorkflowBinding }
}

function readWorkflowDraftFromMapping(mappings: ComfyuiLocalCardProps['mappings'], modelKey: string, vendorKeyForMapping: string): WorkflowDraft | null {
  const mapping = mappings?.find((item) => item.vendorKey === vendorKeyForMapping && item.modelKey === modelKey)
  const create = mapping?.create
  const body = create && typeof create === 'object' ? (create as { body?: unknown }).body : null
  const prompt = body && typeof body === 'object' ? (body as { prompt?: unknown }).prompt : null
  if (!prompt || typeof prompt !== 'object' || Array.isArray(prompt)) return null
  return { text: JSON.stringify(prompt, null, 2) }
}

export function ComfyuiLocalCard({ vendorKey, instanceName, enabled, baseUrl, models, mappings, onChanged }: ComfyuiLocalCardProps): React.JSX.Element | null {
  const { t } = useTranslation()
  // 多实例：所有写操作都打到**这一台**（缺省第一台，存量调用零改动）。
  const key = vendorKey || COMFYUI_VENDOR_KEY
  const isFirstInstance = key === COMFYUI_VENDOR_KEY
  const catalog = getDesktopBridge()?.modelCatalog
  const [health, setHealth] = React.useState<ComfyuiHealth | null>(null)
  const [checking, setChecking] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [editingWorkflowKey, setEditingWorkflowKey] = React.useState<string | null>(null)
  const [activeWorkflowActionKey, setActiveWorkflowActionKey] = React.useState<string | null>(null)
  const [addrDraft, setAddrDraft] = React.useState(baseUrl || 'http://127.0.0.1:8188')
  const shownAddr = baseUrl || 'http://127.0.0.1:8188'

  const probe = React.useCallback(async (): Promise<ComfyuiHealth> => {
    if (!catalog?.probeComfyui) return { ok: false, error: t('onboardingProviders.comfyLocal.unsupportedProbe') }
    setChecking(true)
    try {
      const r = await catalog.probeComfyui(baseUrl || undefined)
      setHealth(r)
      return r
    } catch (e) {
      const r = { ok: false as const, error: e instanceof Error ? e.message : String(e) }
      setHealth(r)
      return r
    } finally {
      setChecking(false)
    }
  }, [catalog, baseUrl, t])

  // 已启用则进卡时探一次，显示当前连接状态。
  React.useEffect(() => {
    if (enabled) void probe()
    else setHealth(null)
  }, [enabled, probe])

  if (!catalog) return null

  const handleEnable = async () => {
    setBusy(true)
    try {
      const r = await probe()
      catalog.upsertVendor({ key, enabled: true }) // 只翻 enabled，applyVendorUpsert 保留 authType/baseUrl
      onChanged()
      toast(r.ok ? t('onboardingProviders.comfyLocal.enabled') : t('onboardingProviders.comfyLocal.enabledWithoutConnection'), r.ok ? 'success' : 'info')
    } catch (e) {
      toast(e instanceof Error ? e.message : t('onboardingProviders.comfyLocal.enableFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleDisable = () => {
    setBusy(true)
    try {
      catalog.upsertVendor({ key, enabled: false })
      setHealth(null)
      onChanged()
      toast(t('onboardingProviders.comfyLocal.disabled'), 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : t('onboardingProviders.comfyLocal.disableFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleSaveAddr = async () => {
    const next = addrDraft.trim()
    if (!next) return
    catalog.upsertVendor({ key, baseUrlHint: next })
    onChanged() // 父组件重查 → baseUrl 变 → useEffect 重探
    toast(t('onboardingProviders.comfyLocal.addressUpdated'), 'success')
  }

  /** 整台移除（仅自己加的第 2+ 台）：连同它名下的工作流一起删——那些工作流指向的是这台的地址，留着是死的。 */
  const handleRemoveInstance = async () => {
    const ok = await confirmDialog({
      title: t('onboardingProviders.comfyInstance.removeTitle'),
      message: t('onboardingProviders.comfyInstance.removeMessage', { name: instanceName || key, count: models.length }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      if (models.length > 0) catalog.deleteModels(models.map((m) => ({ vendorKey: key, modelKey: m.modelKey })))
      catalog.deleteVendor?.(key)
      onChanged()
      toast(t('onboardingProviders.comfyInstance.removed', { name: instanceName || key }), 'success')
    } catch (e) {
      void alertDialog({ title: t('onboardingProviders.drawer.deleteFailed'), message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteModel = async (model: { modelKey: string; labelZh: string }) => {
    const ok = await confirmDialog({
      title: t('onboardingProviders.comfyLocal.deleteWorkflowTitle'),
      message: t('onboardingProviders.comfyLocal.deleteWorkflowMessage', { name: model.labelZh }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!ok) return
    try {
      catalog.deleteModels([{ vendorKey: key, modelKey: model.modelKey }])
      onChanged()
      toast(t('onboardingProviders.comfyLocal.workflowDeleted', { name: model.labelZh }), 'success')
    } catch (e) {
      void alertDialog({ title: t('onboardingProviders.drawer.deleteFailed'), message: e instanceof Error ? e.message : String(e) })
    }
  }

  const cardStatus: 'ok' | 'todo' = enabled && health?.ok ? 'ok' : 'todo'
  const statusLabel = !enabled
    ? t('onboardingProviders.comfyLocal.status.notEnabled')
    : checking && !health
      ? t('onboardingProviders.comfyLocal.status.checking')
      : health?.ok
        ? t('onboardingProviders.comfyLocal.status.running')
        : t('onboardingProviders.comfyLocal.status.disconnected')

  const addrRow = (
    <div className="flex flex-col gap-2">
      <span className="text-caption text-oxlyc-ink-60 whitespace-nowrap">{t('onboardingProviders.comfyLocal.addressLabelCloud')}</span>
      <div className="flex flex-col gap-2">
        <input
          value={addrDraft} onChange={(e) => setAddrDraft(e.target.value)} spellCheck={false}
              placeholder={t('onboarding.comfyuiBaseUrlPlaceholder')}
          className="w-full h-8 px-2 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper text-caption font-mono text-oxlyc-ink focus:border-oxlyc-accent outline-none"
        />
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleSaveAddr}
            disabled={!addrDraft.trim() || addrDraft.trim() === shownAddr}
            className="h-8 px-3 inline-flex items-center gap-1 rounded-oxlyc-sm bg-oxlyc-accent text-oxlyc-paper text-caption font-semibold hover:bg-oxlyc-ink disabled:opacity-40"
          >
            <IconCheck size={15} stroke={1.8} />{t('onboardingProviders.comfyLocal.saveAddress')}
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <FoldableModelCard
      glyph={<IconServerBolt size={16} stroke={1.6} />}
      glyphTone="ink"
      name={instanceName || t('onboardingProviders.comfyLocal.cardName')}
      subtitle={t('onboardingProviders.comfyLocal.cloudSubtitle')}
      status={cardStatus}
      statusLabel={statusLabel}
      defaultExpanded={false}
    >
      {!enabled ? (
        <>
          {addrRow}
          <div className="text-micro text-oxlyc-ink-30 leading-relaxed">
            {t('onboardingProviders.comfyLocal.defaultLocalPrefix')} <code className="font-mono">127.0.0.1:8188</code>{t('onboardingProviders.comfyLocal.cloudAddressHint')}
          </div>
          <button
            type="button" onClick={handleEnable} disabled={busy || checking}
            className={cn('w-full h-9 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper text-body-sm font-semibold',
              'inline-flex items-center justify-center gap-1.5 hover:bg-oxlyc-accent disabled:opacity-50')}
          >
            <IconPlugConnected size={15} stroke={1.8} />{checking ? t('onboardingProviders.comfyLocal.checkingButton') : t('onboardingProviders.comfyLocal.enableButton')}
          </button>
          <button type="button" onClick={() => window.open('https://github.com/comfyanonymous/ComfyUI', '_blank', 'noopener')} className="self-start inline-flex items-center gap-1 text-micro text-oxlyc-ink-30 hover:text-oxlyc-accent">
            {t('onboardingProviders.comfyLocal.installHintCloud')}<IconExternalLink size={12} stroke={1.6} />
          </button>
        </>
      ) : (
        <>
          {health?.ok ? (
            <div className="flex items-start gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 px-3 py-2.5">
              <IconCircleCheck size={17} className="shrink-0 mt-0.5 text-workbench-success" />
              <div className="min-w-0">
                <div className="text-body-sm font-semibold text-oxlyc-ink">{t('onboardingProviders.comfyLocal.connected')}{health.version ? <span className="text-oxlyc-ink-60 font-normal">{t('onboardingProviders.comfyLocal.version', { version: health.version })}</span> : null}</div>
                <div className="text-caption text-oxlyc-ink-60 mt-0.5">{health.summary}</div>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 px-3 py-2.5">
              <IconAlertTriangle size={17} className="shrink-0 mt-0.5 text-oxlyc-accent" />
              <div className="min-w-0">
                <div className="text-body-sm font-semibold text-oxlyc-ink">{checking ? t('onboardingProviders.comfyLocal.checkingShort') : t('onboardingProviders.comfyLocal.enabledButDisconnectedShort')}</div>
                <div className="text-caption text-oxlyc-ink-60 mt-0.5">{t('onboardingProviders.comfyLocal.reconnectBeforeAddress')} <code className="font-mono">{shownAddr}</code>{t('onboardingProviders.comfyLocal.reconnectAfterShort')}</div>
              </div>
            </div>
          )}

          {models.map((m) => {
            const isVideo = m.kind === 'video'
            const Icon = isVideo ? IconMovie : IconPhoto
            const canDelete = m.modelKey !== BUILTIN_COMFYUI_TXT2IMG_MODEL_KEY
            const draft = canDelete ? readWorkflowDraft(m.meta) ?? readWorkflowDraftFromMapping(mappings, m.modelKey, key) : null
            const canEdit = Boolean(draft)
            const actionsVisible = activeWorkflowActionKey === m.modelKey
            return (
            <React.Fragment key={m.modelKey}>
              <div
                className="flex items-center gap-2.5 px-3 py-2 bg-oxlyc-ink-05 rounded-oxlyc-sm"
                onMouseEnter={() => setActiveWorkflowActionKey(m.modelKey)}
                onMouseLeave={() => setActiveWorkflowActionKey((key) => key === m.modelKey ? null : key)}
                onFocus={() => setActiveWorkflowActionKey(m.modelKey)}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    setActiveWorkflowActionKey((key) => key === m.modelKey ? null : key)
                  }
                }}
              >
                <Icon size={16} className="text-oxlyc-ink-60" />
                <div className="flex-1 min-w-0"><div className="text-body-sm text-oxlyc-ink truncate">{m.labelZh}</div><div className="text-micro text-oxlyc-ink-30">{isVideo ? t('onboardingProviders.comfyWorkflow.video') : t('onboardingProviders.comfyWorkflow.image')} {t('onboardingProviders.comfyLocal.workflowKindSuffix')}</div></div>
                {canDelete ? (
                  <span className="flex h-7 w-16 shrink-0 items-center justify-end">
                    {actionsVisible ? (
                    <span className="flex items-center gap-1">
                      {canEdit ? (
                        <button
                          type="button"
                          aria-label={t('onboardingProviders.comfyLocal.editWorkflowAria', { name: m.labelZh })}
                          title={t('onboardingProviders.comfyLocal.editWorkflowTitle')}
                          onClick={() => setEditingWorkflowKey(m.modelKey)}
                          className="grid size-7 place-items-center rounded-oxlyc-sm text-oxlyc-ink-30 hover:bg-oxlyc-ink-10 hover:text-oxlyc-ink-60"
                        >
                          <IconPencil size={14} stroke={1.7} />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        aria-label={t('onboardingProviders.comfyLocal.deleteWorkflowAria', { name: m.labelZh })}
                        title={t('onboardingProviders.comfyLocal.deleteWorkflowActionTitle')}
                        onClick={() => void handleDeleteModel(m)}
                        className="grid size-7 place-items-center rounded-oxlyc-sm text-oxlyc-ink-30 hover:bg-oxlyc-ink-10 hover:text-workbench-danger"
                      >
                        <IconTrash size={14} stroke={1.7} />
                      </button>
                    </span>
                    ) : (
                      <span className="text-micro text-oxlyc-accent bg-oxlyc-accent-soft px-2 py-0.5 rounded-full">{t('onboardingProviders.comfyLocal.modelEnabled')}</span>
                    )}
                  </span>
                ) : (
                  <span className="text-micro text-oxlyc-accent bg-oxlyc-accent-soft px-2 py-0.5 rounded-full">{t('onboardingProviders.comfyLocal.modelEnabled')}</span>
                )}
              </div>
              {editingWorkflowKey === m.modelKey && draft ? (
                <ComfyuiWorkflowImportPanel
                  vendorKey={key}
                  initial={{ modelKey: m.modelKey, labelZh: m.labelZh, text: draft.text, binding: draft.binding }}
                  onCancel={() => setEditingWorkflowKey(null)}
                  onImported={() => { setEditingWorkflowKey(null); onChanged() }}
                />
              ) : null}
            </React.Fragment>
            )
          })}

          {/* 模板库（T2）：读用户自己 ComfyUI 里的几百个官方模板——「我这台能用什么」的主入口 */}
          <ComfyuiTemplateLibrary vendorKey={key} modelLabels={models.map((m) => m.labelZh)} onImported={onChanged} />

          {/* 预置模板（S5）：内置 WAN2.2，离线也有一条能用的路（ComfyUI 没模板包时的兜底） */}
          <ComfyuiPresetSection modelLabels={models.map((m) => m.labelZh)} onImported={onChanged} />

          {/* 自定义工作流导入（S4）：内置文生图之外，用户可导入自己的 WAN 文生/图生视频等工作流 */}
          <ComfyuiWorkflowImportPanel vendorKey={key} onImported={onChanged} />

          {addrRow}

          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void probe()} disabled={checking} className="inline-flex items-center gap-1 h-8 px-2.5 text-caption text-oxlyc-ink-60 rounded-oxlyc-sm border border-oxlyc-line hover:border-oxlyc-accent hover:text-oxlyc-accent disabled:opacity-50">
              <IconRefresh size={13} stroke={1.7} className={checking ? 'animate-spin' : undefined} />{checking ? t('onboardingProviders.comfyLocal.checkingInline') : t('onboardingProviders.comfyLocal.recheck')}
            </button>
            <span className="flex-1" />
            <button type="button" onClick={handleDisable} disabled={busy} className="text-caption text-oxlyc-ink-40 hover:text-workbench-danger disabled:opacity-50">{t('onboardingProviders.comfyLocal.disable')}</button>
            {/* 多实例：自己加的那几台可以整台移除；第一台是种子（只能停用，不给删——删了种子会被重种回来） */}
            {!isFirstInstance ? (
              <button type="button" onClick={handleRemoveInstance} disabled={busy} className="text-caption text-oxlyc-ink-40 hover:text-workbench-danger disabled:opacity-50">
                {t('onboardingProviders.comfyInstance.remove')}
              </button>
            ) : null}
          </div>
        </>
      )}
    </FoldableModelCard>
  )
}
