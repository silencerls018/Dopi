import React from 'react'
import { useTranslation } from 'react-i18next'
import { VideoPreviewDialog } from '../../../media/VideoPreviewDialog'
import { claimExclusiveVideoPlayback } from './videoPlaybackExclusivity'
import { extractVideoFrameToNode } from './extractVideoFrameToNode'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { MediaTechnicalInfoOverlay } from './MediaTechnicalInfoOverlay'
import { setMediaInfoVisible, useMediaInfoVisible } from './mediaInfoPreference'
import { ImagePreviewDialog } from '../../../media/ImagePreviewDialog'

type Props = {
  node: GenerationCanvasNode
  mediaType: 'image' | 'video'
  url: string
  title: string
  onClose: () => void
}

// 图片 / 视频节点共用的放大预览。图片同视频一样 Portal 到 document.body：
// 视觉上覆盖整个应用窗口，DOM 上也不再处于无限画布的事件捕获链中。
export default function NodeMediaPreviewDialog({ node, mediaType, url, title, onClose }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const mediaInfoVisible = useMediaInfoVisible()
  const canvasViewport =
    typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.workbench-generation__canvas')
  const generationWorkspace = canvasViewport?.closest<HTMLElement>('.workbench-generation') ?? null

  React.useEffect(() => {
    if (mediaType === 'image') return
    const handleMediaInfoToggle = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return
      const target = event.target
      if (
        target instanceof HTMLElement
        && (target.matches('input, textarea, select') || target.isContentEditable)
      ) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) setMediaInfoVisible(!mediaInfoVisible)
    }
    document.addEventListener('keydown', handleMediaInfoToggle, true)
    return () => document.removeEventListener('keydown', handleMediaInfoToggle, true)
  }, [mediaInfoVisible, mediaType])

  const mediaTypeLabel =
    mediaType === 'video' ? t('generationCommon.imagePreview.video') : t('generationCommon.imagePreview.image')
  const dialogTitle = title.trim() || mediaTypeLabel

  if (!canvasViewport) return <></>

  if (mediaType === 'video') {
    return (
      <VideoPreviewDialog
        url={url}
        title={dialogTitle}
        ariaLabel={t('generationCommon.imagePreview.mediaAria', { title: dialogTitle })}
        onClose={onClose}
        onCaptureCurrentFrame={(seconds) => extractVideoFrameToNode(node, seconds)}
        onPlay={(event) => claimExclusiveVideoPlayback(event.currentTarget)}
        onOpenStateElement={generationWorkspace}
        overlay={mediaInfoVisible ? <MediaTechnicalInfoOverlay url={url} mediaType="video" /> : null}
      />
    )
  }

  return (
    <ImagePreviewDialog url={url}
      title={t('generationCommon.imagePreview.mediaHeader', { type: mediaTypeLabel, title: dialogTitle })}
      ariaLabel={t('generationCommon.imagePreview.mediaAria', { title: dialogTitle })}
      onClose={onClose} onOpenStateElement={generationWorkspace}
      onToggleInfo={() => setMediaInfoVisible(!mediaInfoVisible)} infoVisible={mediaInfoVisible}
      overlay={mediaInfoVisible ? <MediaTechnicalInfoOverlay url={url} mediaType="image" /> : null} />
  )
}
