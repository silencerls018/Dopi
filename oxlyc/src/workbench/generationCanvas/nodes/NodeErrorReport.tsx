import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconChevronDown, IconChevronRight, IconCircleCheck, IconCopy, IconRefresh, IconReplace, IconSettings } from '@tabler/icons-react'
import doubaoLogo from '../../../assets/vendor-logos/doubao.png'
import { DesignModal, WorkbenchButton } from '../../../design'
import { toast } from '../../../ui/toast'
import { isKnownVendor } from '../../../config/knownVendors'
import { setPendingCustomCallIntent } from '../../../ui/onboarding/customCallIntent'
import { isComfyuiVendorKey } from '../runner/comfyuiTaskControl'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { canReconnectDoubao, reconnectDoubaoMedia } from './doubaoReconnect'
import { doubaoRuntimeWaitState } from '../../observability/classifyError'
import { elevenLabsPurpose } from '../../../../electron/catalog/elevenLabsSchema'
import { elevenAudioMode } from '../../../../electron/catalog/elevenLabsMusicPlan'
import { classifyGenerationError } from '../runner/generationRunController'
import { narrateErrorActionLabel, type GenerationErrorAction } from '../../observability/narrate'
import './audioStripReports.css'

const ACTION_ICON: Record<GenerationErrorAction, typeof IconRefresh> = {
  'copy-receipt': IconCopy,
  retry: IconRefresh,
  'switch-model': IconReplace,
  'open-model-access': IconSettings,
}

/**
 * 生成失败态 —— 节点正文内联错误卡（方案 B，2026-06-03 6 角色评审后重构）。
 *
 * 旧版是「顶部徽标 + 底部橙条 + 点击 portal 弹层」三件套：未分类时「生成失败」重复三遍、
 * 真正报错被折叠两层、弹层向下弹盖住 composer。新版直接铺满节点正文（图片本来就没生成出来），
 * 一屏给出 **原因 + 人话建议 + 重试**；「复制详情 / 技术详情」降为次要；composer 不再被遮挡。
 * 删掉 portal + 手搓定位 + wheel-dismiss + z-index 魔数（连带清掉那部分工程债）。
 *
 * 分类仍走 runner 的 `classifyGenerationError`（唯一真相源），UI 不自己解析错误。
 */
/** 报文对不上那几类：hint 行末尾给「自定义调用」小入口（主按钮结构不动，2026-07-30 拍板守住）。 */
const CUSTOM_CALL_HINT_KINDS = new Set(['model-config', 'image-route-disabled', 'model-unavailable-upstream'])

export function NodeErrorReport({
  message,
  onRetry,
  meta,
  audioStrip = false,
}: {
  message: string
  onRetry?: () => void
  audioStrip?: boolean
  /** 节点 meta（内部经 nodeSelectedModelAddress 取双键寻址，防同名 modelKey 误路由）。 */
  meta?: Record<string, unknown>
}): React.JSX.Element {
  const { t } = useTranslation()
  const report = classifyGenerationError(message, elevenAudioMode(meta, elevenLabsPurpose(meta) || ''))
  const [showRaw, setShowRaw] = React.useState(false)
  const [copied, setCopied] = React.useState<'task' | 'details'>()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const bodyRef = React.useRef<HTMLDivElement>(null)
  const address = React.useMemo(() => nodeSelectedModelAddress(meta), [meta])
  const doubao = canReconnectDoubao(report.raw, address)
  const [connection, setConnection] = React.useState<{ state: 'pending' | 'ready' | 'failed'; error?: string }>()
  React.useEffect(() => { setConnection(undefined) }, [message, address.modelKey, address.vendorKey])
  React.useEffect(() => { setCopied(undefined); setShowRaw(false) }, [message])
  const connecting = doubao && connection?.state === 'pending'
  const connected = doubao && connection?.state === 'ready'
  const state = doubao && !connected && (doubaoRuntimeWaitState(connection?.error || '') ?? doubaoRuntimeWaitState(report.raw))
  const verifyOnly = state === 'menu' || state === 'account'
  const waiting = state === 'loading' || state === 'timed-out'
  const reason = !doubao ? report.reason
    : connected ? t('generationCommon.error.doubaoConnected')
    : state === 'menu' ? t('generationCommon.error.doubaoMenuPending')
    : state === 'account' ? t('generationCommon.error.doubaoAccountChanged')
    : waiting ? t('generationCommon.error.doubaoChatPending')
    : t('generationCommon.error.doubaoOffline')
  const hint = !doubao ? report.hint
    : connecting ? t('generationCommon.error.doubaoLoadingHint')
    : waiting ? t('generationCommon.error.doubaoChatHint')
    : connection?.error || t(connected ? 'generationCommon.error.doubaoReady' : 'generationCommon.error.doubaoReconnectHint')
  const diagnostic = doubao && connection?.error && connection.error !== report.raw
    ? connection.error + '\n\n' + report.raw : report.raw
  React.useLayoutEffect(() => {
    const body = bodyRef.current
    if (doubao && body) body.scrollTop = body.querySelector('pre')?.offsetTop ?? 0
  }, [doubao, showRaw])

  async function handleReconnect(event: React.MouseEvent) {
    event.stopPropagation()
    if (!doubao || connecting) return
    const attempt = { state: 'pending' } as const
    setShowRaw(false)
    setConnection(attempt)
    try {
      await reconnectDoubaoMedia({ ...address, verifyOnly })
      setConnection(current => current === attempt ? { state: 'ready' } : current)
    } catch (error) {
      const message = error instanceof Error ? error.message : t('generationCommon.error.doubaoFailed')
      setConnection(current => current === attempt ? { state: 'failed', error: message } : current)
    }
  }
  // 自定义调用入口目标：节点当前模型属于「自定义/中转家」才给（内置家各有专属通道，不添噪音）。
  const customCallTarget = React.useMemo(() => {
    const { modelKey, vendorKey } = address
    if (!modelKey || !vendorKey || !CUSTOM_CALL_HINT_KINDS.has(report.kind)) return null
    if (isKnownVendor(vendorKey)) return null
    if (vendorKey === 'dreamina' || vendorKey === 'codex-local' || isComfyuiVendorKey(vendorKey)) return null
    return { vendorKey, modelKey, label: modelKey }
  }, [address, report.kind])

  const handleOpenCustomCall = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (!customCallTarget) return
      setPendingCustomCallIntent({ vendorKey: customCallTarget.vendorKey, modelKey: customCallTarget.modelKey })
      window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog'))
    },
    [customCallTarget],
  )
  const handleRetry = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      onRetry?.()
    },
    [onRetry],
  )

  /**
   * 「换个模型」= 打开**本节点已经在屏幕上**的那个模型下拉（错误卡下方 composer 里的模型芯片）。
   * 故意不在卡里内联第二个 picker：换模型要跟着重置参数/解析档案（NodeParameterControls 的
   * handleModelChange），复制一份就是并行版（P1）。这里只做一次 UI nudge，写入仍走那个唯一入口。
   */
  const handleSwitchModel = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      const nodeRoot = rootRef.current?.closest('[data-node-id]')
      const trigger = nodeRoot?.querySelector<HTMLElement>(`[aria-label="${t('generationCommon.parameters.model')}"]`)
      trigger?.scrollIntoView({ block: 'nearest' })
      trigger?.click()
    },
    [t],
  )

  /** 「去模型接入」复用已有全局事件。 */
  const handleOpenModelAccess = React.useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog'))
  }, [])

  const handleCopy = React.useCallback(
    async (event: React.MouseEvent, taskId?: string) => {
      event.stopPropagation()
      try {
        await navigator.clipboard.writeText(taskId || diagnostic)
        setCopied(taskId ? 'task' : 'details')
      } catch {
        setShowRaw(true)
        toast(t('generationCommon.error.copyFailed'), 'warning')
      }
    },
    [diagnostic, t],
  )
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(undefined), 1200)
    return () => window.clearTimeout(timer)
  }, [copied])

  const actionHandlers: Record<GenerationErrorAction, ((event: React.MouseEvent) => void) | undefined> = {
    'copy-receipt': event => void handleCopy(event, report.taskId),
    retry: onRetry ? handleRetry : undefined,
    'switch-model': handleSwitchModel,
    'open-model-access': handleOpenModelAccess,
  }
  const primaryAction = doubao && onRetry ? 'retry' : actionHandlers[report.primary] ? report.primary : 'open-model-access'
  const secondaryAction = doubao && onRetry ? 'switch-model' : report.secondary !== primaryAction && actionHandlers[report.secondary] ? report.secondary : null

  const primaryLabel = primaryAction === 'copy-receipt' && copied === (report.taskId ? 'task' : 'details')
    ? t('generationCommon.error.copied') : narrateErrorActionLabel(primaryAction, 'primary', report.taskId)
  const detailsLabel = t(copied === 'details' ? 'generationCommon.error.copied' : 'generationCommon.error.copyDetails')

  // The compact card and the 72px audio strip leave too little room for inline details.
  const modalDetails = audioStrip || Boolean(report.compactHint)
  const details = !showRaw ? null : modalDetails ? (
    <DesignModal opened centered size="lg" zIndex={10000} onClose={() => setShowRaw(false)}
      title={t('generationCommon.error.technicalDetails')}
      onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
      <div data-canvas-keyboard-lock="true" data-canvas-wheel-lock="true" data-canvas-pointer-lock="true"
        className="grid min-w-0 gap-3 select-text text-body-sm">
        <strong className="min-w-0 break-words">{reason}</strong>
        {hint && <p className="min-w-0 break-words">{hint}</p>}
        <pre className="min-w-0 overflow-auto whitespace-pre-wrap break-all rounded-oxlyc-sm bg-oxlyc-ink-05 p-3 font-oxlyc-mono text-caption"
          style={{ maxHeight: '45vh' }} tabIndex={0}>{diagnostic}</pre>
        <WorkbenchButton className="justify-self-end" onClick={handleCopy}>
          {detailsLabel}
        </WorkbenchButton>
      </div>
    </DesignModal>
  ) : (
    <pre
      className="mb-2 max-h-[88px] select-text overflow-auto whitespace-pre-wrap break-all rounded-oxlyc-sm bg-oxlyc-ink-05 p-2 font-oxlyc-mono text-micro text-oxlyc-ink-60"
      onPointerDown={(event) => event.stopPropagation()}
    >
      {diagnostic}
    </pre>
  )

  return (
    <div
      ref={rootRef}
      role={connected ? 'status' : 'alert'}
      aria-label={connected ? reason : t('generationCommon.error.failedAria', { reason })}
      data-doubao-connection={doubao ? (connection?.state ?? 'offline') : undefined}
      data-credit-refund={report.kind === 'credit-refund' || undefined}
      className="generation-node-error absolute inset-0 z-[5] flex flex-col rounded-oxlyc p-4"
      // 不拦 pointerdown：错误卡 inset-0 盖住整个节点正文，若 stopPropagation 会让节点**拖不动也选不中**
      // （用户真机反馈）。放行 → 节点可拖可选、参数框正常弹；复制错误详情走卡里的「复制详情」按钮（不靠划选）。
    >
      {/* 正文区独立滚动 —— 这一层是结构保证，不是样式偏好：错误卡铺满节点正文，而节点可以很小，
          hint + 上游原话却可以很长。不给正文独立滚动，长文案会把整排动作按钮顶出卡外，用户连
          「换个模型」都点不到（2026-07-31 走查几何断言抓到：436×245 的节点上按钮底边越界）。
          内容短时它照旧撑满剩余高度，按钮仍贴底，视觉与旧版一致。
          onWheel 停冒泡：画布用 bubble 阶段的 wheel 缩放，不停的话在卡里滚 = 缩放画布。 */}
      <div ref={bodyRef} className="generation-node-error__body min-h-0 flex-1 overflow-y-auto" onWheel={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-start gap-2">
          {connected ? <IconCircleCheck size={16} stroke={1.8} className="mt-[1px] shrink-0 text-oxlyc-accent" />
            : <IconAlertTriangle size={16} stroke={1.8} className="mt-[1px] shrink-0 text-oxlyc-danger" />}
          <span className="select-text cursor-text text-body font-semibold leading-snug text-oxlyc-ink">{reason}</span>
        </div>
        {hint || customCallTarget ? (
          <p className="generation-node-error__hint select-text cursor-text text-caption leading-relaxed text-oxlyc-ink-60">
            {hint}
            {customCallTarget ? (
              <button
                type="button"
                onClick={handleOpenCustomCall}
                aria-label={t('onboardingProviders.customCall.errorCardHintAria', { name: customCallTarget.label })}
                className="ml-1 cursor-pointer text-oxlyc-accent hover:underline"
              >
                {t('onboardingProviders.customCall.errorCardHint')}
              </button>
            ) : null}
          </p>
        ) : null}
        {/* 服务商真实原话——提到可见区，别再让用户去折叠的「技术详情」里挖（一脸懵逼的根源）。
            break-words 不能省：上游原话常是一整串没有空格的 JSON/URL（如方舟的
            `{"code":"InputImageSensitiveContentDetected.PrivacyInformation",…}`），窄节点上会横向
            溢出被切掉右半截（同一次走查截图抓到）。 */}
        {!doubao && report.providerMessage ? (
          <p className="mt-2 select-text cursor-text break-words rounded-oxlyc-sm bg-oxlyc-ink-05 p-2 text-caption leading-relaxed text-oxlyc-ink-60">
            <span className="text-oxlyc-ink-40">{t('generationCommon.error.providerMessage')}</span>
            {report.providerMessage}
          </p>
        ) : null}
        {report.compactHint && (
          <p className="generation-node-error__compact-hint select-text cursor-text text-caption text-oxlyc-ink-60">{report.compactHint}</p>
        )}
        {report.taskId && (
          <p className="generation-node-error__task-id mt-2 select-text cursor-text break-all font-oxlyc-mono text-caption text-oxlyc-ink-60"
            onPointerDown={event => event.stopPropagation()}>
            {t('generationCommon.error.taskId', { id: report.taskId })}
          </p>
        )}
        {doubao && details}
      </div>

      {!doubao && details}
      {doubao && !connected ? (
        <div className="generation-node-error__connect">
          <WorkbenchButton size="sm" data-doubao-reconnect="" loading={connecting}
            onPointerDown={event => event.stopPropagation()} onClick={handleReconnect}>
            {!connecting && <img src={doubaoLogo} alt="" className="h-5 w-5 rounded-full" />}
            {connecting ? t('generationCommon.error.doubaoConnecting')
              : verifyOnly ? t('generationCommon.error.doubaoRefresh')
              : waiting ? t('generationCommon.error.doubaoVerify') : t('generationCommon.error.doubaoRestart')}
          </WorkbenchButton>
        </div>
      ) : null}

      {/* 主动作按类型走（narrate 的 ACTION_BY_KIND）：确定性失败给「换个模型/去模型接入」，
          偶发失败才给「重试」。以前一律红「重试」，和「重试还会是同样结果」的文案自相矛盾。 */}
      <div className="generation-node-error__actions flex items-center gap-2">
        {report.helpLink ? (
          <a className="inline-flex items-center justify-center rounded-oxlyc-sm bg-oxlyc-ink px-3 py-1 text-caption font-medium text-oxlyc-paper"
            href={report.helpLink.href} target="_blank" rel="noreferrer" onClick={event => event.stopPropagation()}>
            {report.helpLink.label}
          </a>
        ) : (() => {
          const PrimaryIcon = ACTION_ICON[primaryAction]
          return (
            <WorkbenchButton
              size="sm"
              disabled={connecting || (verifyOnly && primaryAction === 'retry')}
              onClick={actionHandlers[primaryAction]}
              aria-label={primaryLabel}
              className="bg-oxlyc-ink text-oxlyc-paper border-0 hover:bg-oxlyc-ink-80"
            >
              <PrimaryIcon size={13} stroke={1.6} />
              {primaryLabel}
            </WorkbenchButton>
          )
        })()}
        {secondaryAction ? (
          <button
            type="button"
            onClick={actionHandlers[secondaryAction]}
            className="text-caption text-oxlyc-ink-40 hover:text-oxlyc-ink"
          >
            {narrateErrorActionLabel(secondaryAction, 'secondary')}
          </button>
        ) : null}
        {(primaryAction !== 'copy-receipt' || report.taskId) && (
          <button type="button" onClick={handleCopy} className="generation-node-error__copy text-caption text-oxlyc-ink-40 hover:text-oxlyc-ink">
            {detailsLabel}
          </button>
        )}
        {!audioStrip && <div className="min-w-0 flex-1" />}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            setShowRaw((value) => !value)
          }}
          aria-expanded={showRaw}
          aria-haspopup={modalDetails ? 'dialog' : undefined}
          className="inline-flex items-center gap-0.5 text-micro text-oxlyc-ink-40 hover:text-oxlyc-ink-60"
        >
          {t('generationCommon.error.technicalDetails')}
          {showRaw ? <IconChevronDown size={13} stroke={1.6} /> : <IconChevronRight size={13} stroke={1.6} />}
        </button>
      </div>
    </div>
  )
}
