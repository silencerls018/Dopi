import React from 'react'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../../../../ui/app-shell/DotMatrixIcon'

function phraseIndex(nodeId: string, count: number): number {
  let hash = 2166136261
  for (let index = 0; index < nodeId.length; index++) {
    hash = Math.imul(hash ^ nodeId.charCodeAt(index), 16777619)
  }
  return (hash >>> 0) % count
}

/** The persisted node ID keeps its phrase stable across renders and project reopening. */
export const GenerationNodeInvitation = React.memo(function GenerationNodeInvitation({ nodeId, mediaKind }: {
  nodeId: string
  mediaKind: 'image' | 'video'
}): React.JSX.Element {
  const { t } = useTranslation()
  const phrases = t('generationCommon.composer.resultPlaceholders', { returnObjects: true }) as string[]

  return (
    <div className="generation-node-invitation" data-empty-media={mediaKind}>
      <div className="generation-node-invitation__content">
        <span className="generation-node-invitation__mark" role="img" aria-label={t(`generationCommon.imagePreview.${mediaKind}`)}>
          <DotMatrixIcon name={mediaKind === 'video' ? 'preview' : 'media-image'} size={32} />
        </span>
        <span className="text-body-sm font-medium text-oxlyc-ink-80">{phrases[phraseIndex(nodeId, phrases.length)]}</span>
      </div>
    </div>
  )
})
