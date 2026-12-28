import { useTranslation } from 'react-i18next'
import { IconMovie } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { toast } from '../../../ui/toast'
import { convertImageShotToVideo } from '../agent/convertShotToVideo'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

/**
 * 分镜预览层的两件 overlay（从 BaseGenerationNode 抽出，R9/R12 防巨壳）：
 * 图片镜头的「转视频」按钮（仅 shots 分类、已出图、非只读、非生成中）——
 *    image-first 桥，逻辑在 agent/convertShotToVideo（纯 store 编排，可单测）。
 */
export function ShotPreviewOverlays({
  node,
  selected,
  readOnly,
  shotIndex,
  hasResult,
  isGenerating,
}: {
  node: GenerationCanvasNode
  selected: boolean
  readOnly: boolean
  shotIndex: number | null
  hasResult: boolean
  isGenerating: boolean
}): React.JSX.Element | null {
  if (shotIndex == null) return null
  const showConvert = !readOnly && node.kind === 'image' && node.result?.type === 'image' && hasResult && !isGenerating
  return (
    showConvert ? <ConvertShotToVideoButton node={node} selected={selected} /> : null
  )
}

/** 悬浮「转视频」按钮：hover/选中浮现，不常驻挡画面。 */
function ConvertShotToVideoButton({ node, selected }: { node: GenerationCanvasNode; selected: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={t('generationCommon.shotConversion.aria')}
      title={t('generationCommon.shotConversion.title')}
      data-convert-shot-to-video={node.id}
      className={cn(
        'absolute bottom-1.5 right-1.5 z-[4] inline-flex items-center gap-1 h-6 px-2 rounded-full',
        'bg-oxlyc-ink/85 text-oxlyc-paper text-micro font-medium shadow-oxlyc-sm backdrop-blur-[2px]',
        'transition-opacity duration-[var(--oxlyc-transition-fast)]',
        selected ? 'opacity-100' : 'opacity-0 group-hover/node:opacity-100 focus-visible:opacity-100',
        'hover:bg-oxlyc-ink focus-visible:outline-2 focus-visible:outline-oxlyc-accent focus-visible:outline-offset-2',
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        const { existed } = convertImageShotToVideo(node)
        toast(
          existed ? t('generationCommon.shotConversion.existing') : t('generationCommon.shotConversion.created'),
          'info',
        )
      }}
    >
      <IconMovie size={12} stroke={1.8} />
      {t('generationCommon.shotConversion.action')}
    </button>
  )
}
