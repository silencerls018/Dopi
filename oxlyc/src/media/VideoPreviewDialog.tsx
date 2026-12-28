import React from 'react'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'
import { OxlycVideoPlayer } from './OxlycVideoPlayer'
import { useVideoPlaybackHeal } from './useVideoPlaybackHeal'
import { VideoPlaybackStatusOverlay } from './VideoPlaybackStatusOverlay'
import { useMediaPreviewSpaceClose } from './useMediaPreviewSpaceClose'

type Props = {
  url: string
  title: string
  ariaLabel: string
  onClose: () => void
  onCaptureCurrentFrame?: (seconds: number) => void | Promise<unknown>
  onPlay?: React.VideoHTMLAttributes<HTMLVideoElement>['onPlay']
  onOpenStateElement?: HTMLElement | null
  overlay?: React.ReactNode
}

/**
 * The one enlarged-video surface used by both canvas nodes and the asset browser.
 * Keeping the dialog, gestures and controls here prevents the two entry points from
 * drifting back into separate players.
 */
export function VideoPreviewDialog({
  url,
  title,
  ariaLabel,
  onClose,
  onCaptureCurrentFrame,
  onPlay,
  onOpenStateElement = null,
  overlay,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  useMediaPreviewSpaceClose(onClose)
  const heal = useVideoPlaybackHeal({ rawUrl: url })
  const dialogRef = React.useRef<HTMLDivElement | null>(null)
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null)

  React.useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousPreviewState = onOpenStateElement?.getAttribute('data-media-preview-open') ?? null
    onOpenStateElement?.setAttribute('data-media-preview-open', 'true')
    dialogRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      if (onOpenStateElement) {
        if (previousPreviewState === null) onOpenStateElement.removeAttribute('data-media-preview-open')
        else onOpenStateElement.setAttribute('data-media-preview-open', previousPreviewState)
      }
      previousFocus?.focus()
    }
  }, [onClose, onOpenStateElement])

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-canvas-pointer-lock="true"
      className="fixed inset-0 z-[10020] flex h-full w-full items-center justify-center overflow-hidden overscroll-contain bg-transparent p-3"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) onClose()
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <div
        className="relative flex h-full w-full items-center justify-center bg-transparent"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <OxlycVideoPlayer
          src={heal.playbackUrl}
          title={title}
          large
          className="rounded-oxlyc bg-transparent shadow-oxlyc-lg"
          crossOrigin="use-credentials"
          autoPlay
          playsInline
          preload="metadata"
          onVideoDoubleClick={onClose}
          onCaptureCurrentFrame={onCaptureCurrentFrame}
          onBlankPointerDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }}
          onPlay={onPlay}
          onError={heal.onError}
          onLoadedMetadata={heal.onLoadedMetadata}
          trailingControl={(
            <button
              ref={closeButtonRef}
              type="button"
              data-video-preview-close="true"
              className={cn(
                'grid size-7 place-items-center rounded-full border-0 text-white/75 transition-colors cursor-pointer',
                'hover:bg-white/[0.09] hover:text-white focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-1',
              )}
              aria-label={t('generationCommon.imagePreview.closeMedia')}
              title={t('generationCommon.imagePreview.closeMediaEsc')}
              onClick={onClose}
            >
              <IconX size={16} stroke={1.8} />
            </button>
          )}
        />
        <VideoPlaybackStatusOverlay healingText={heal.healingText} failureText={heal.failureText} className="rounded-oxlyc" />
        {overlay}
      </div>
    </div>,
    document.body,
  )
}
