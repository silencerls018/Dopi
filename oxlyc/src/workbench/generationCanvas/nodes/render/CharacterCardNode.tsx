/**
 * 角色卡只展示完整图片；名称与编辑入口由外层 CanvasNodeTitle 提供。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { readCharacterMeta } from '../../model/nodeMetaFields'
import { EMPTY_BG_CLASS, UploadFallback } from './CardCommon'
import { useNodeImageUpload } from '../../adapters/useNodeImageUpload'
import { DeferredNodeImage } from '../DeferredNodeMedia'
import type { ImageMeasurements } from '../nodeMediaMeasurements'
import { resolveNodeVisualSize } from '../nodeSizing'

type Props = {
  node: GenerationCanvasNode
  readOnly?: boolean
} & ImageMeasurements

function CharacterCardNodeImpl({ node, readOnly, onNaturalSize, onPreviewAspectRatio }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const meta = readCharacterMeta(node)
  const handleUpload = useNodeImageUpload(node.id, 'character-card-upload')
  const hasImage = Boolean(node.result?.url)
  const displayWidth = resolveNodeVisualSize(node).width

  return (
    <div className={cn('relative w-full h-full rounded-oxlyc-sm overflow-hidden bg-oxlyc-paper')} title={meta.tagline}>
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
          <UploadFallback accept="image/*" label={t('generationCommon.card.character.image')} onUpload={handleUpload} />
        )}
      </div>
    </div>
  )
}

const CharacterCardNode = React.memo(CharacterCardNodeImpl, (prev, next) => prev.node === next.node && prev.readOnly === next.readOnly)
CharacterCardNode.displayName = 'CharacterCardNode'
export default CharacterCardNode
