import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconClockSearch, IconMessageCircle, IconRefresh } from '@tabler/icons-react'
import { doubaoMediaPauseReason } from '../../../../electron/shared/doubaoMediaPause'
import { cn } from '../../../utils/cn'
import { WorkbenchButton } from '../../../design'
import { recoverableProviderReason } from '../runner/recoverableTimeout'
import { selectedVendor } from '../runner/catalogTaskResolve'
import { isDoubaoMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { doubaoAspectRecovery } from '../store/doubaoAspectRecovery'
import { DoubaoVideoPause } from './DoubaoVideoPause'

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
}): React.JSX.Element {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState(false)
  const original = doubaoAspectRecovery(node)
  const vendor = node.runs?.[0]?.query?.vendor || node.progress?.query?.vendor || selectedVendor(node)
  const doubao = isDoubaoMediaVendor(vendor)
  const reason = vendor === 'sixhome' || doubao ? recoverableProviderReason(node.error) : undefined
  const pause = doubao && !original ? doubaoMediaPauseReason(reason) : undefined
  const title = original ? t('generationCommon.recoverable.originalTitle')
    : pause === 'confirmation' ? t('generationCommon.recoverable.doubaoConfirmationTitle')
    : pause === 'attention' ? t('generationCommon.recoverable.doubaoAttentionTitle')
    : t('generationCommon.recoverable.title')
  const description = original
    ? t('generationCommon.recoverable.originalDescription', { size: original.current.size.replace('x', '×'), ratio: original.current.ratio })
    : pause === 'confirmation' ? t('generationCommon.recoverable.doubaoConfirmationDescription')
    : pause === 'attention' ? t('generationCommon.recoverable.doubaoAttentionDescription')
    : reason || t('generationCommon.recoverable.description')
  const action = original ? t('generationCommon.recoverable.originalAction')
    : pause ? t('generationCommon.recoverable.doubaoQuery') : t('generationCommon.recoverable.recover')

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

  if (vendor === 'doubao-native-video' && pause && pause !== 'attention') {
    const run = node.runs?.[0]
    const taskId = run?.query?.taskId || node.progress?.query?.taskId || run?.taskId || node.progress?.taskId
    // A fast recheck may finish in the same React update and invalidate the
    // previous review even when the receipt and reason did not change.
    return <DoubaoVideoPause key={JSON.stringify([node.id, run?.id, taskId, pause, run?.updatedAt])} node={node} taskId={taskId} pause={pause} pending={pending}
      onRecover={onRecover && handleRecover} onDismiss={onDismiss && handleDismiss} />
  }

  return (
    <div
      role="status"
      aria-label={original || pause ? title : t('generationCommon.recoverable.aria')}
      className={cn(
        // 旧结果的历史和拆开按钮在 z-[8]，取回操作必须盖住它们。
        'generation-node-recoverable absolute inset-0 z-10 flex min-w-0 flex-col gap-1 overflow-hidden rounded-oxlyc px-3 py-1.5',
        // 不透明纸底盖住棋盘格占位；细描边用中性 line（非 danger）——一眼是「等待中/可找回」不是「失败」。
        'bg-oxlyc-paper border border-oxlyc-line',
        pause && 'items-center justify-center gap-2 text-center',
      )}
    >
      <div className={cn('flex shrink-0 items-center gap-2', pause ? 'px-6' : 'pr-7')}>
        {pause ? <IconMessageCircle size={24} stroke={1.8} className="shrink-0 rounded-full bg-oxlyc-accent-soft p-1 text-oxlyc-accent" />
          : <IconClockSearch size={16} stroke={1.6} className="mt-[1px] shrink-0 text-oxlyc-ink-60" />}
        <span className="select-text cursor-text text-body font-bold leading-snug text-oxlyc-ink">
          {title}
        </span>
      </div>
      <p className={cn('min-h-0 select-text cursor-text overflow-y-auto overscroll-contain [overflow-wrap:anywhere] text-caption text-oxlyc-ink-60',
        pause ? 'max-w-xs whitespace-pre-line text-balance leading-normal' : 'flex-1 leading-snug')}
        onWheel={event => { if (event.currentTarget.scrollHeight > event.currentTarget.clientHeight) event.stopPropagation() }}>
        {description}
        {original?.older && t('generationCommon.recoverable.originalHistory')}
      </p>

      <div className={cn('flex shrink-0 flex-wrap items-center gap-y-1', pause ? 'justify-center gap-x-3' : 'justify-between gap-x-2')}
        onPointerDown={event => event.stopPropagation()}>
        {onRecover ? (
          <WorkbenchButton
            size="sm"
            onClick={handleRecover}
            loading={pending}
            className={cn('bg-oxlyc-ink text-oxlyc-paper border-0 hover:bg-oxlyc-accent disabled:opacity-50', pause && 'rounded-oxlyc-sm px-2')}
          >
            {!pending && <IconRefresh size={13} stroke={1.6} />}
            {pending ? t('generationCommon.recoverable.recovering') : action}
          </WorkbenchButton>
        ) : null}
        {onDismiss ? (
          <button type="button" disabled={pending} onClick={handleDismiss}
            title={pause ? t('generationCommon.recoverable.doubaoDismissHint') : undefined}
            className="whitespace-nowrap text-caption text-oxlyc-ink-60 hover:text-oxlyc-ink">
            {pause ? t('generationCommon.recoverable.doubaoDismiss') : t('generationCommon.recoverable.dismiss')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
