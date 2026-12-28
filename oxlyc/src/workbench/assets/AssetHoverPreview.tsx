import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconMusic, IconVideo } from '@tabler/icons-react'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import type { PreviewProfile } from '../../../electron/media/previewCacheContract'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { cn } from '../../utils/cn'
import { audioAssetPaletteKey, type AssetRef } from './assetTypes'

export type PreviewMedia = Pick<AssetRef, 'name' | 'kind' | 'renderUrl' | 'thumbUrl'>
  & Partial<Pick<AssetRef, 'id' | 'ownerNodeId' | 'ownerResultId' | 'isHistoricalResult'>>
export type HoverContext = 'tile' | 'choice' | 'mention'

function hasCover({ kind, renderUrl, thumbUrl }: PreviewMedia): boolean {
  return kind === 'image' || (kind === 'video' && Boolean(thumbUrl || parseOxlycLocalAssetUrl(renderUrl)))
}

/** Small chooser tiles share the asset cache. Only a hovered video without a poster needs a video element. */
export function AssetChoiceThumbnail({ media, className, alt = '', iconSize = 18, profile }: {
  media: PreviewMedia; className: string; alt?: string; iconSize?: number; profile?: PreviewProfile
}): React.ReactElement {
  if (media.kind !== 'audio' && hasCover(media)) {
    return <AssetThumbnail url={media.renderUrl} kind={media.kind} profile={profile} fallbackUrl={media.thumbUrl} alt={alt} className={className} />
  }
  const Icon = media.kind === 'audio' ? IconMusic : IconVideo
  return <span className={cn('grid place-items-center bg-oxlyc-ink-05 text-oxlyc-ink-60', className)}><Icon size={iconSize} /></span>
}

export function HoverContent({ media, context }: { media: PreviewMedia; context: HoverContext }): React.JSX.Element {
  const { t } = useTranslation()
  const { renderUrl, kind, thumbUrl, name } = media
  if (kind === 'audio') {
    const fallback = renderUrl.length <= 2048 && !/^(?:blob|data):/i.test(renderUrl) ? renderUrl : name
    const paletteKey = audioAssetPaletteKey({ ...media, id: media.id || fallback })
    return <AudioWaveformPlayer url={renderUrl} title={name} paletteKey={paletteKey} autoPlay={context === 'mention'} />
  }
  if (!hasCover(media)) return <video src={renderUrl} muted playsInline preload="metadata" className="block h-full w-full object-contain" />
  return <AssetThumbnail url={renderUrl} kind={kind} profile="canvas" fallbackUrl={kind === 'video' ? thumbUrl : undefined}
    pendingLabel={t('settings.performance.pending')} failureLabel={t('media.loadFailed')} className="block h-full w-full object-contain" />
}
