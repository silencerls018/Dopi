import React from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { VideoPreviewDialog } from '../../media/VideoPreviewDialog'
import { claimExclusiveVideoPlayback } from '../generationCanvas/nodes/videoPlaybackExclusivity'
import { extractVideoFrameAssetToNode } from '../generationCanvas/nodes/extractVideoFrameToNode'
import type { AssetRef } from './assetTypes'
import { ImagePreviewDialog } from '../../media/ImagePreviewDialog'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'

// 成果与素材库复用独立的 body-portal 图片/视频预览，不依赖主画布是否挂载或可见。
export function AssetPreviewDialog({ asset, onClose }: { asset: AssetRef; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const title = asset.name || ''

  React.useEffect(() => {
    if (asset.kind !== 'audio') return undefined
    // capture 阶段拦 Esc：素材库/画布也监听 window keydown，先于它们关预览（不误删节点等）。
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [asset.kind, onClose])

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

  return createPortal(
    <div
      className={cn('fixed inset-0 z-[10000] flex items-center justify-center overflow-hidden bg-transparent p-5')}
      role="dialog"
      aria-modal="true"
      aria-label={t('assetLibrary.previewAria', { name: title })}
      onDoubleClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <button
        type="button"
        className={cn(
          'absolute right-4 top-4 z-[3] grid size-9 place-items-center rounded-full border-0 cursor-pointer',
          'bg-oxlyc-overlay-chip text-oxlyc-paper hover:bg-oxlyc-overlay-chip-strong',
          'focus-visible:outline-2 focus-visible:outline-oxlyc-paper focus-visible:outline-offset-2',
        )}
        aria-label={t('assetLibrary.previewClose')}
        onClick={onClose}
      >
        <IconX size={18} stroke={1.8} />
      </button>

        <div
          className="rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-lg"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div style={{ width: 'min(88vw, 760px)', height: 96 }}><AudioWaveformPlayer url={asset.renderUrl} title={title} autoPlay /></div>
        </div>
    </div>,
    document.body,
  )
}
