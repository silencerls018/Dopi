import React from 'react'
import { useTranslation } from 'react-i18next'
import { isBoundShotBlockingImage } from '../../../../electron/shared/shotBlockingLinks'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { ShotDrawingCaptions, type ShotDrawingCaption } from '../components/shotDrawingGraph'
import { ShotDrawingLabel } from './ShotDrawingLabel'
import { cn } from '../../../utils/cn'
import { EditableNodeTitle } from './render/EditableNodeTitle'
import { IconPhoto, IconVideo } from '@tabler/icons-react'

type TitleProps = {
  node: GenerationCanvasNode
  editable?: boolean
  color?: string
  mediaKind?: 'image' | 'video'
}

export function CanvasNodeTitle(props: TitleProps) {
  return isBoundShotBlockingImage(props.node) ? <DrawingTitle {...props} /> : <Title {...props} />
}

function DrawingTitle(props: TitleProps) {
  const caption = React.useContext(ShotDrawingCaptions).get(props.node.id)
  return <Title {...props} caption={caption} />
}

function Title({ node, editable = true, color, mediaKind, caption }: TitleProps & { caption?: ShotDrawingCaption }) {
  const value = caption?.title || node.title || ''
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'absolute bottom-[calc(100%+6px)] left-0 z-[6] inline-flex min-h-6 min-w-0 w-max max-w-[50%] items-center',
        'rounded-oxlyc-sm bg-oxlyc-paper px-2 py-1 shadow-oxlyc-sm',
        'pointer-events-auto text-caption text-oxlyc-ink',
      )}
      data-canvas-node-title="true"
      data-drawing-role={caption?.role}
      data-visual-tag={color ? 'true' : undefined}
      style={color ? { backgroundColor: `color-mix(in srgb, ${color} 20%, var(--oxlyc-paper))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 46%, transparent)` } : undefined}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {color && <span className="mr-1.5 size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
      {mediaKind ? <span data-node-title-icon={mediaKind} className="mr-1.5 inline-flex shrink-0" aria-hidden>
        {mediaKind === 'video' ? <IconVideo size={14} /> : <IconPhoto size={14} />}
      </span> : null}
      {caption && <span className="drawing-role">{t(`generationCommon.composer.blockingUse.${caption.role}`)}</span>}
      {editable ? (
        <EditableNodeTitle
          nodeId={node.id}
          value={value}
          placeholder={t('generationCommon.node.unnamed')}
          className="truncate text-caption font-semibold text-oxlyc-ink"
        />
      ) : (
        <span className="min-w-0 truncate font-semibold" title={value || t('generationCommon.node.unnamed')}>
          {value || t('generationCommon.node.unnamed')}
        </span>
      )}
      {caption && <ShotDrawingLabel caption={caption} />}
    </div>
  )
}
