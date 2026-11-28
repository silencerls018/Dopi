import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconMusic, IconVideo } from '@tabler/icons-react'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { cn } from '../../utils/cn'
import { afterCanvasInteraction } from '../generationCanvas/components/canvasInteractionQuiet'
import type { AssetKind, AssetRef } from './assetTypes'

type PreviewMedia = Pick<AssetRef, 'name' | 'kind' | 'renderUrl' | 'thumbUrl'>
type HoverContext = 'tile' | 'choice' | 'mention'
const GAP = 8

export function assetHoverPreviewBounds(
  rect: { left: number; right: number; top: number; height?: number },
  viewport: { width: number; height: number },
  mentionKind?: AssetKind,
): { left: number; top: number; width: number; height: number } {
  const availableWidth = Math.max(1, viewport.width - GAP * 2)
  const availableHeight = Math.max(1, viewport.height - GAP * 2)
  const size = Math.min(320, availableWidth, availableHeight)
  const width = mentionKind ? Math.min(280, availableWidth) : size
  const height = mentionKind ? Math.min(mentionKind === 'audio' ? 104 : 180, availableHeight) : size
  const right = rect.right + GAP
  const left = rect.left - width - GAP
  const top = mentionKind ? rect.top + ((rect.height ?? 0) - height) / 2 : rect.top
  const bottomGap = mentionKind ? GAP : GAP * 2
  const alignedTop = Math.max(GAP, Math.min(top, viewport.height - height - bottomGap))
  if (right + width <= viewport.width - GAP) return { width, height, left: right, top: alignedTop }
  if (left >= GAP) return { width, height, left: Math.min(left, viewport.width - width - GAP), top: alignedTop }
  // On a narrow display keep the hovered choice visible when there is room above or below it.
  const below = rect.top + (rect.height ?? 0) + GAP
  const above = rect.top - height - GAP
  const stackedTop = below + height <= viewport.height - GAP ? below : above >= GAP ? above : alignedTop
  return { width, height, left: Math.max(GAP, Math.min(rect.left, viewport.width - width - GAP)), top: stackedTop }
}

function hasCover({ kind, renderUrl, thumbUrl }: PreviewMedia): boolean {
  return kind === 'image' || (kind === 'video' && Boolean(thumbUrl || parseOxlycLocalAssetUrl(renderUrl)))
}

/** Small chooser tiles share the asset cache. Only a hovered video without a poster needs a video element. */
export function AssetChoiceThumbnail({ media, className, alt = '', iconSize = 18 }: {
  media: PreviewMedia; className: string; alt?: string; iconSize?: number
}): JSX.Element {
  if (media.kind !== 'audio' && hasCover(media)) {
    return <AssetThumbnail url={media.renderUrl} kind={media.kind} fallbackUrl={media.thumbUrl} alt={alt} className={className} />
  }
  const Icon = media.kind === 'audio' ? IconMusic : IconVideo
  return <span className={cn('grid place-items-center bg-oxlyc-ink-05 text-oxlyc-ink-60', className)}><Icon size={iconSize} /></span>
}

function HoverContent({ media, context }: { media: PreviewMedia; context: HoverContext }): JSX.Element {
  const { t } = useTranslation()
  const { renderUrl, kind, thumbUrl, name } = media
  if (kind === 'audio') return <AudioWaveformPlayer url={renderUrl} title={name} autoPlay={context === 'mention'} />
  if (!hasCover(media)) return <video src={renderUrl} muted playsInline preload="metadata" className="block h-full w-full object-contain" />
  return <AssetThumbnail url={renderUrl} kind={kind} profile="canvas" fallbackUrl={kind === 'video' ? thumbUrl : undefined}
    pendingLabel={t('settings.performance.pending')} failureLabel={t('media.loadFailed')} className="block h-full w-full object-contain" />
}

/** Shared by reference tiles, pickers and inline mentions. Load the large preview only while it is visible. */
export function useAssetHoverPreview(media: PreviewMedia, context: HoverContext = 'tile') {
  const { renderUrl, kind, thumbUrl } = media
  const [position, setPosition] = React.useState<{ host: HTMLElement; bounds: ReturnType<typeof assetHoverPreviewBounds> } | null>(null)
  const cleanup = React.useRef<() => void>()
  const hide = React.useCallback(() => {
    cleanup.current?.()
    cleanup.current = undefined
    setPosition(null)
  }, [])
  React.useEffect(() => {
    setPosition(null)
    return () => cleanup.current?.()
  }, [renderUrl, kind, thumbUrl, context])
  const onMouseEnter = (event: React.MouseEvent<HTMLElement>) => {
    const element = event.currentTarget
    const view = element.ownerDocument.defaultView
    if (!view || !renderUrl || (kind === 'audio' && context === 'tile')) return
    cleanup.current?.()
    const show = () => {
      if (!element.isConnected) return
      const bounds = assetHoverPreviewBounds(element.getBoundingClientRect(), { width: view.innerWidth, height: view.innerHeight },
        context === 'mention' || kind === 'audio' ? kind : undefined)
      setPosition({ host: element.ownerDocument.body, bounds })
    }
    const cancel = context === 'mention' ? undefined : afterCanvasInteraction(show, 450)
    if (context === 'mention') show()
    view.addEventListener('scroll', hide, true)
    view.addEventListener('resize', hide)
    view.addEventListener('blur', hide)
    cleanup.current = () => {
      cancel?.()
      view.removeEventListener('scroll', hide, true)
      view.removeEventListener('resize', hide)
      view.removeEventListener('blur', hide)
    }
  }
  const overlay = position ? createPortal(
    <div data-asset-hover-preview={kind} aria-hidden="true" ref={element => { if (element) element.inert = true }}
      className={cn('pointer-events-none fixed z-[10000] grid place-items-center overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg',
        kind === 'audio' && context === 'choice' && '[&_.audio-waveform-tools]:hidden [&_.audio-waveform-toggle]:hidden')}
      style={position.bounds}>
      <HoverContent media={media} context={context} />
    </div>, position.host,
  ) : null
  return { onMouseEnter, onMouseLeave: hide, overlay }
}

export function AssetPreviewButton({ media, onMouseEnter, onMouseLeave, onClick, ...button }: {
  media: PreviewMedia
} & React.ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  const preview = useAssetHoverPreview(media, 'choice')
  return <>
    <button type="button" {...button}
      onMouseEnter={event => { onMouseEnter?.(event); preview.onMouseEnter(event) }}
      onMouseLeave={event => { preview.onMouseLeave(); onMouseLeave?.(event) }}
      onClick={event => { preview.onMouseLeave(); onClick?.(event) }} />
    {preview.overlay}
  </>
}
