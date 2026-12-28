/**
 * 场景卡只展示完整图片；名称与编辑入口由外层 CanvasNodeTitle 提供。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { readSceneMeta } from '../../model/nodeMetaFields'
import { EMPTY_BG_CLASS, UploadFallback } from './CardCommon'
import { useNodeImageUpload } from '../../adapters/useNodeImageUpload'
import { DeferredNodeImage } from '../DeferredNodeMedia'
import type { ImageMeasurements } from '../nodeMediaMeasurements'
import { resolveNodeVisualSize } from '../nodeSizing'

type Props = {
  node: GenerationCanvasNode
  readOnly?: boolean
} & ImageMeasurements

function SceneCardNodeImpl({ node, readOnly, onNaturalSize, onPreviewAspectRatio }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const meta = readSceneMeta(node)
  const hasImage = Boolean(node.result?.url)
  const displayWidth = resolveNodeVisualSize(node).width
  const handleUpload = useNodeImageUpload(node.id, 'scene-card-upload')

  return (
    <div className={cn('relative w-full h-full rounded-oxlyc overflow-hidden bg-oxlyc-paper')} title={meta.mood?.join(' · ')}>
      <div className={cn('relative w-full h-full overflow-hidden', !hasImage && EMPTY_BG_CLASS)}>
        {hasImage ? (
          <DeferredNodeImage
            readOnly={readOnly}
            src={node.result!.url!}
            previewSrc={node.result?.thumbnailUrl}
            displayWidth={displayWidth}
            onNaturalSize={onNaturalSize}
            onPreviewAspectRatio={onPreviewAspectRatio}
            alt={node.title || ''}
            className="w-full h-full object-contain object-center select-none pointer-events-none"
          />
        ) : (
          <UploadFallback accept="image/*" label={t('generationCommon.card.scene.image')} onUpload={handleUpload} />
        )}
      </div>
    </div>
  )
}

const SceneCardNode = React.memo(SceneCardNodeImpl, (prev, next) => prev.node === next.node && prev.readOnly === next.readOnly)
SceneCardNode.displayName = 'SceneCardNode'
export default SceneCardNode
