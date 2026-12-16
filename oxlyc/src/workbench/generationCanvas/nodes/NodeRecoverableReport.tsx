import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconClockSearch, IconRefresh } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { WorkbenchButton } from '../../../design'
import { recoverableProviderReason } from '../runner/recoverableTimeout'
import { selectedVendor } from '../runner/catalogTaskResolve'
import { isDoubaoMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { doubaoAspectRecovery } from '../store/doubaoAspectRecovery'

/**
 * 可找回态（recoverable）—— 节点正文内联面板。
 *
 * 异步任务轮询超时但**上游可能仍在跑/已出片**：刻意不进红色错误桶（那会误导用户以为白花了钱），
 * 而是中性提示 + 「重新拉取结果」一键找回（query 非 generate，不扣费、不弹确认）。
 * 续查所需的 vendor/modelKey/kind/taskId 都在节点上（taskId 已落盘），主进程无状态重建查询，
 * 故重启 App 后这个按钮照样能把片子拉回来。视觉与 NodeErrorReport 同骨架（铺满正文），但用中性纸底。
 */
export function NodeRecoverableReport({
  onRecover,
  onDismiss,
  node,
}: {
  onRecover?: () => Promise<void>
  onDismiss?: () => void
  node: GenerationCanvasNode
}): JSX.Element {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState(false)
  const original = doubaoAspectRecovery(node)
  const vendor = node.runs?.[0]?.query?.vendor || node.progress?.query?.vendor || selectedVendor(node)
  const reason = vendor === 'sixhome' || isDoubaoMediaVendor(vendor) ? recoverableProviderReason(node.error) : undefined
  const title = original ? t('generationCommon.recoverable.originalTitle') : t('generationCommon.recoverable.title')
  const description = original
    ? t('generationCommon.recoverable.originalDescription', { size: original.current.size.replace('x', '×'), ratio: original.current.ratio })
    : reason || t('generationCommon.recoverable.description')
  const action = original ? t('generationCommon.recoverable.originalAction') : t('generationCommon.recoverable.recover')

  const handleRecover = React.useCallback(
    async (event: React.MouseEvent) => {
      event.stopPropagation()
      if (pending) return
      setPending(true)
      try {
        await onRecover?.()
      } finally {
        setPending(false)
      }
    },
    [onRecover, pending],
  )

  const handleDismiss = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      onDismiss?.()
    },
    [onDismiss],
  )

  return (
    <div
      role="status"
      aria-label={original ? title : t('generationCommon.recoverable.aria')}
      className={cn(
        // 旧结果的历史和拆开按钮在 z-[8]，取回操作必须盖住它们。
        'absolute inset-0 z-10 flex min-w-0 flex-col gap-1 overflow-hidden rounded-oxlyc px-3 py-1.5',
        // 不透明纸底盖住棋盘格占位；细描边用中性 line（非 danger）——一眼是「等待中/可找回」不是「失败」。
        'bg-oxlyc-paper border border-oxlyc-line',
      )}
    >
      <div className="flex shrink-0 items-center gap-2 pr-7">
        <IconClockSearch size={16} stroke={1.6} className="mt-[1px] shrink-0 text-oxlyc-ink-60" />
        <span className="select-text cursor-text text-body font-bold leading-snug text-oxlyc-ink">
          {title}
        </span>
      </div>
      <p className="min-h-0 flex-1 select-text cursor-text overflow-y-auto overscroll-contain [overflow-wrap:anywhere] text-caption leading-snug text-oxlyc-ink-60"
        onWheel={event => { if (event.currentTarget.scrollHeight > event.currentTarget.clientHeight) event.stopPropagation() }}>
        {description}
        {original?.older && t('generationCommon.recoverable.originalHistory')}
      </p>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1" onPointerDown={event => event.stopPropagation()}>
        {onRecover ? (
          <WorkbenchButton
            size="sm"
            onClick={handleRecover}
            loading={pending}
            className="bg-oxlyc-ink text-oxlyc-paper border-0 hover:bg-oxlyc-accent disabled:opacity-50"
          >
            {!pending && <IconRefresh size={13} stroke={1.6} />}
            {pending ? t('generationCommon.recoverable.recovering') : action}
          </WorkbenchButton>
        ) : null}
        {onDismiss ? (
          <button type="button" disabled={pending} onClick={handleDismiss} className="whitespace-nowrap text-caption text-oxlyc-ink-60 hover:text-oxlyc-ink">
            {t('generationCommon.recoverable.dismiss')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
