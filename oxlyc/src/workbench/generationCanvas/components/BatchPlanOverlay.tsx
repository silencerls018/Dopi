// 执行计划画布原位预览(harness S2b,获批样张方案 A):
// 波次徽标盖在节点左上角(① 先跑、②③ 等前置),被拦节点标 ⚠;顶部确认条一句话+两个键。
// 外挂 overlay,不喂 GenerationCanvas/BaseGenerationNode 两个白名单巨壳(R12);
// 坐标随 store 的 zoom/offset 实时换算(screen = pos*zoom + offset),徽标不随缩放变大。
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { IconListCheck } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { waveIndexByNode } from '../runner/dependencyWaves'
import { useBatchPlanPreviewStore } from './batchPlanPreview'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

export function BatchPlanOverlay() {
  const { t } = useTranslation()
  const plan = useBatchPlanPreviewStore((state) => state.plan)
  const origin = useBatchPlanPreviewStore((state) => state.origin)
  const visible = useProjectCanvasStore(state => state.projectId === origin?.projectId && state.activeCanvasId === origin?.canvasId)
  const cancel = useBatchPlanPreviewStore((state) => state.cancel)
  const confirm = useBatchPlanPreviewStore((state) => state.confirm)
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const zoom = useGenerationCanvasStore((state) => state.canvasZoom)
  const offset = useGenerationCanvasStore((state) => state.canvasOffset)
  if (!plan || !visible) return null

  const waveByNode = waveIndexByNode(plan)
  const blockedById = new Map(plan.blocked.map((item) => [item.nodeId, item]))
  const planCount = plan.waves.flat().length
  const firstWaveCount = plan.waves[0]?.length ?? 0

  return (
    <div className="absolute inset-0 z-[45] pointer-events-none" data-batch-plan-overlay data-canvas-keyboard-lock>
      {nodes.map((node) => {
        const wave = waveByNode.get(node.id)
        const blockedInfo = blockedById.get(node.id)
        if (!wave && !blockedInfo) return null
        const left = node.position.x * zoom + offset.x
        const top = node.position.y * zoom + offset.y
        return (
          <span
            key={node.id}
            className={cn(
              'absolute flex h-6 min-w-6 items-center justify-center rounded-full px-1',
              'text-micro font-medium border -translate-x-1/2 -translate-y-1/2',
              blockedInfo
                ? 'bg-workbench-danger-soft text-workbench-danger border-workbench-danger'
                : 'bg-oxlyc-accent-soft text-oxlyc-accent border-oxlyc-accent',
            )}
            style={{ left, top }}
            title={blockedInfo ? blockedInfo.detail : t('generationCommon.batchPlan.waveTitle', { wave })}
          >
            {blockedInfo ? '⚠' : wave}
          </span>
        )
      })}
      <div
        className={cn(
          'pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2',
          'flex w-max max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper py-2 px-3 shadow-oxlyc-md',
        )}
      >
        <IconListCheck size={16} className={cn('shrink-0 text-oxlyc-accent')} aria-hidden />
        <span className={cn('text-body-sm font-medium text-oxlyc-ink')}>
          {t('generationCommon.batchPlan.summary', { count: planCount, waves: plan.waves.length })}
        </span>
        <span className={cn('text-caption text-oxlyc-ink-60')}>
          {t('generationCommon.batchPlan.firstWave', { count: firstWaveCount })}
          {plan.blocked.length > 0 ? t('generationCommon.batchPlan.blocked', { count: plan.blocked.length }) : ''}
        </span>
        <WorkbenchButton className={cn('h-7 min-h-7 px-3 cursor-pointer')} onClick={cancel}>
          {t('generationCommon.batchPlan.cancel')}
        </WorkbenchButton>
        <WorkbenchButton
          className={cn(
            'h-7 min-h-7 px-3 cursor-pointer bg-oxlyc-ink text-oxlyc-paper border-oxlyc-ink hover:bg-oxlyc-ink hover:text-oxlyc-paper',
          )}
          onClick={() => void confirm()}
          disabled={planCount === 0}
        >
          {t('generationCommon.batchPlan.generate')}
        </WorkbenchButton>
      </div>
    </div>
  )
}
