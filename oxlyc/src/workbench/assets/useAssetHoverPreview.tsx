import React from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../../utils/cn'
import { afterCanvasInteraction } from '../generationCanvas/components/canvasInteractionQuiet'
import type { AssetKind } from './assetTypes'
import { HoverContent, type PreviewMedia, type HoverContext } from './AssetHoverPreview'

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

/** Shared by reference tiles, pickers and inline mentions. Load the large preview only while it is visible. */
export function useAssetHoverPreview(media: PreviewMedia, context: HoverContext = 'tile') {
  const { renderUrl, kind, thumbUrl } = media
  const [position, setPosition] = React.useState<{ host: HTMLElement; bounds: ReturnType<typeof assetHoverPreviewBounds> } | null>(null)
  const cleanup = React.useRef<() => void>(undefined)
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
      className={cn('pointer-events-none fixed z-[10000] overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg',
        kind === 'audio' ? 'grid place-items-center' : 'p-1',
        kind === 'audio' && context === 'choice' && '[&_.audio-waveform-tools]:hidden [&_.audio-waveform-toggle]:hidden')}
      style={position.bounds}>
      <HoverContent media={media} context={context} />
    </div>, position.host,
  ) : null
  return { onMouseEnter, onMouseLeave: hide, overlay }
}
