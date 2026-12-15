// 「一键整理」交互态（从 GenerationCanvas 抽出，R9/R12 防巨壳）。
// 管整理动作 + 滑入过渡的临时开关：整理瞬间给节点容器开 transform 过渡让节点滑入归位，
// ~600ms 后关掉——**只在整理瞬间开**，否则拖拽时 transform 过渡会让节点迟滞跟手（手感 bug）。
import React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { TidyLayoutMode, TidyLayoutSummary } from '../store/tidyCanvasLayout'
import { isMacCanvasPlatform } from './canvasPointerGestureModel'

const TIDY_ANIM_MS = 600

export function tidyFeedback(summary: TidyLayoutSummary, t: TFunction) {
  const { categoryCounts, movedCount, busyCount, lockedCount, fixedGroupMemberCount, overlapCount } = summary
  if (!Object.values(categoryCounts).some(Boolean)) return t('generationCommon.canvas.tidyEmpty')
  const shortcut = isMacCanvasPlatform(typeof navigator === 'undefined' ? '' : navigator.platform) ? '⌘Z' : 'Ctrl+Z'
  const action = movedCount ? t('generationCommon.canvas.tidied', { count: movedCount, shortcut })
    : t('generationCommon.canvas.tidyUnchanged')
  return [
    action,
    lockedCount && t('generationCommon.canvas.tidyLocked', { count: lockedCount }),
    busyCount && t('generationCommon.canvas.tidyBusy', { count: busyCount }),
    fixedGroupMemberCount && t('generationCommon.canvas.tidyGroup', { count: fixedGroupMemberCount }),
    overlapCount && t('generationCommon.canvas.tidyOverlap', { count: overlapCount }),
  ].filter(Boolean).join(' · ')
}

export function useTidyCanvas(categoryId: string): {
  isTidying: boolean
  tidy: (mode: TidyLayoutMode, targetAspect: number) => void
} {
  const { t } = useTranslation()
  const tidyCategory = useGenerationCanvasStore((state) => state.tidyCategory)
  const [isTidying, setIsTidying] = React.useState(false)
  const timerRef = React.useRef<number | null>(null)

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const tidy = React.useCallback(
    (mode: TidyLayoutMode, targetAspect: number) => {
      let summary: TidyLayoutSummary
      try {
        summary = tidyCategory(categoryId, targetAspect, mode)
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
        return
      }
      toast(tidyFeedback(summary, t), summary.overlapCount ? 'warning' : 'info')
      if (!summary.movedCount) return
      setIsTidying(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setIsTidying(false), TIDY_ANIM_MS)
    },
    [categoryId, tidyCategory, t],
  )

  return { isTidying, tidy }
}
