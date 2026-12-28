// 标题栏「任务」入口。住工作台常驻 windowbar —— 跨创作/生成/预览三区都可见，
// 正是「切到创作页就看不见生成跑到哪了」的解药。
// 方案：docs/archive/plan/2026-08-02-task-center-queue.md，样张 2026-08-02 拍板。
//
// 按钮同时表达“任务列表入口”和当前状态：名称常显，有活时 accent + 数字徽标，失败时转提醒色。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchButton } from '../../design'
import { cn } from '../../utils/cn'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore, type GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import { originDocument } from '../generationCanvas/runner/generationOwner'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { TaskCenterPanel } from './TaskCenterPanel'
import { buildTaskCenterView, resolveTaskButtonTone } from './taskCenterEntries'
import { useBatchFinishNotifier } from './useBatchFinishNotifier'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { WorkDotMatrix } from '../../ui/animation/WorkDotMatrix'
import { useWorkPatternEnabled } from '../../ui/animation/workDotMatrixPreference'

type Props = {
  /** 点任务行时把用户带到画布上那个节点。 */
  onRevealNode?: (nodeId: string) => void
}

export function TaskCenterButton({ onRevealNode }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [opened, setOpened] = React.useState(false)
  const closePanel = React.useCallback(() => setOpened(false), [])
  const entries = useGenerationQueueStore((state) => state.entries)
  const batches = useGenerationQueueStore((state) => state.batches)
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const { projectId, activeCanvasId, canvases } = useProjectCanvasStore()
  const findNode = React.useMemo(() => {
    const indices = new Map<string, Map<string, GenerationCanvasNode>>()
    return (entry: GenerationQueueEntry) => {
      const owner = batches[entry.batchId]?.owner
      if (!owner) return
      const key = JSON.stringify([owner.projectId, owner.canvasId])
      let index = indices.get(key)
      if (!index) {
        const source = owner.projectId === projectId
          ? (owner.canvasId === activeCanvasId ? nodes : canvases.find(canvas => canvas.id === owner.canvasId)?.snapshot.nodes)
          : originDocument({ ...owner, sceneName: owner.sceneName, nodeTitle: '' })?.nodes
        index = new Map(source?.map(node => [node.id, node]))
        indices.set(key, index)
      }
      return index.get(entry.nodeId)
    }
  }, [activeCanvasId, batches, canvases, nodes, projectId])

  // 失焦提醒的订阅住这里：本按钮全程挂载（跟着顶栏），是最稳的宿主。
  useBatchFinishNotifier()

  // E2E 专用桥（同 CameraMoveCaptureHost 的既有写法）：仅当 localStorage['__oxlycE2E']==='1' 时把队列 store
  // 挂到 window，供 R13 走查在页面上下文里摆出各种队列状态截图取证。生产从不置该标志 → 永不暴露。
  React.useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage?.getItem('__oxlycE2E') === '1') {
        ;(window as unknown as { __oxlycQueueStore?: unknown }).__oxlycQueueStore = useGenerationQueueStore
      }
    } catch {
      // localStorage 不可用 → 跳过
    }
  }, [])

  const summary = React.useMemo(
    () => buildTaskCenterView({ entries, batches, findNode, fallbackTitle: '', now: Date.now() }).summary,
    [entries, batches, findNode],
  )
  const tone = resolveTaskButtonTone(summary)
  const pending = summary.running + summary.queued
  const patternEnabled = useWorkPatternEnabled()

  return (
    <>
      <TooltipProvider delayDuration={250} disableHoverableContent>
        <Tooltip>
          <TooltipTrigger asChild>
            <WorkbenchButton
              className={cn(
                'app-no-drag',
                'relative font-inherit text-body-sm',
                'transition-[background,color] duration-[var(--oxlyc-transition-fast)]',
                'oxlyc-appbar__ghost inline-flex h-[30px] items-center gap-1.5 rounded-[var(--oxlyc-radius-sm)] border border-transparent px-2.5',
                tone === 'busy'
                  ? 'bg-transparent text-oxlyc-accent hover:bg-oxlyc-accent-soft'
                  : tone === 'failed'
                    ? 'bg-transparent text-oxlyc-danger hover:bg-oxlyc-ink-05'
                    : 'bg-transparent text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
              )}
              aria-label={t('taskCenter.title')}
              aria-pressed={opened}
              data-task-center-trigger="true"
              onClick={() => setOpened((value) => !value)}
            >
              {patternEnabled && summary.running > 0 && tone === 'busy' ? (
                <WorkDotMatrix size={18} autoplay />
              ) : (
                <DotMatrixIcon
                  name={tone === 'failed' ? 'task-help' : 'task-alert'}
                  size={18}
                  className={tone === 'busy' ? 'animate-pulse motion-reduce:animate-none' : undefined}
                />
              )}
              <span className="max-[1100px]:hidden">{t('taskCenter.title')}</span>
              {pending > 0 ? (
                <span
                  className="min-w-4 rounded-pill bg-oxlyc-accent-soft px-1 text-center text-micro tabular-nums text-oxlyc-accent"
                >
                  {pending}
                </span>
              ) : null}
            </WorkbenchButton>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('taskCenter.title')}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <TaskCenterPanel opened={opened} findNode={findNode} onClose={closePanel} {...(onRevealNode ? { onRevealNode } : {})} />
    </>
  )
}
