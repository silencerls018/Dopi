import { useTranslation } from 'react-i18next'
import { VideoPreviewDialog } from '../../media/VideoPreviewDialog'
import { claimExclusiveVideoPlayback } from '../generationCanvas/nodes/videoPlaybackExclusivity'
import { extractVideoFrameAssetToNode } from '../generationCanvas/nodes/extractVideoFrameToNode'
import type { AssetRef } from './assetTypes'
import { ImagePreviewDialog } from '../../media/ImagePreviewDialog'

// 成果与素材库复用独立的 body-portal 图片/视频预览，不依赖主画布是否挂载或可见。
export function AssetPreviewDialog({ asset, onClose }: { asset: AssetRef; onClose: () => void }): React.JSX.Element | null {
  const { t } = useTranslation()
  const title = asset.name || ''

  if (asset.kind === 'image') {
    return <ImagePreviewDialog url={asset.renderUrl} title={title}
      ariaLabel={t('assetLibrary.previewAria', { name: title })} onClose={onClose} />
  }

  if (asset.kind === 'video') {
    return (
      <VideoPreviewDialog
        url={asset.renderUrl}
        title={title}
        ariaLabel={t('assetLibrary.previewAria', { name: title })}
        onClose={onClose}
        onCaptureCurrentFrame={(seconds) => extractVideoFrameAssetToNode(asset, seconds)}
        onPlay={(event) => claimExclusiveVideoPlayback(event.currentTarget)}
      />
    )
  }

  return null
}
