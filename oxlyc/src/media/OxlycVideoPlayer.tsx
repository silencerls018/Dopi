import React from 'react'
import { IconPhotoPlus, IconPlayerPause, IconPlayerPlayFilled, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'

type Props = Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'controls' | 'src' | 'onDoubleClick'> & {
  src: string
  title: string
  large?: boolean
  containerClassName?: string
  trailingControl?: React.ReactNode
  onBlankPointerDown?: (event: React.PointerEvent<HTMLVideoElement>) => void
  onVideoDoubleClick?: () => void
  onCaptureCurrentFrame?: (seconds: number) => void | Promise<unknown>
}

type VolumeControlProps = {
  muted: boolean
  volume: number
  large?: boolean
  onToggleMuted: () => void
  onVolumeChange: (volume: number) => void
}

export function OxlycVideoVolumeControl({
  muted,
  volume,
  large = false,
  onToggleMuted,
  onVolumeChange,
}: VolumeControlProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="group/volume flex shrink-0 items-center">
      <button
        type="button"
        className={cn('grid shrink-0 place-items-center rounded-full text-white/65 transition-colors hover:bg-white/[0.07] hover:text-white', large ? 'size-7' : 'size-5')}
        aria-label={muted ? t('timelinePreview.unmute') : t('timelinePreview.mute')}
        title={muted ? t('timelinePreview.unmute') : t('timelinePreview.mute')}
        onClick={onToggleMuted}
      >
        {muted ? <IconVolumeOff size={large ? 15 : 11} stroke={1.5} aria-hidden="true" /> : <IconVolume size={large ? 15 : 11} stroke={1.5} aria-hidden="true" />}
      </button>
      <div className={cn(
        'overflow-hidden opacity-0 transition-[width,opacity,margin] duration-150 group-hover/volume:ml-1 group-hover/volume:opacity-100 group-focus-within/volume:ml-1 group-focus-within/volume:opacity-100',
        large ? 'w-0 group-hover/volume:w-20 group-focus-within/volume:w-20' : 'w-0 group-hover/volume:w-14 group-focus-within/volume:w-14',
      )}>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={muted ? 0 : volume}
          className="oxlyc-video-player__volume block w-full cursor-default"
          aria-label={t('timelinePreview.volume')}
          onChange={(event) => onVolumeChange(Number(event.currentTarget.value))}
        />
      </div>
    </div>
  )
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** Shared custom player for enlarged canvas previews and the asset library. */
export function OxlycVideoPlayer({
  src,
  title,
  large = false,
  containerClassName,
  trailingControl,
  onBlankPointerDown,
  onVideoDoubleClick,
  onCaptureCurrentFrame,
  className,
  muted: initialMuted = false,
  onLoadedMetadata,
  onLoadedData,
  onPlay,
  onPause,
  onTimeUpdate,
  onDurationChange,
  onVolumeChange,
  onPointerDown,
  onClick,
  ...videoProps
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const [hovered, setHovered] = React.useState(false)
  const [controlsFocused, setControlsFocused] = React.useState(false)
  const [paused, setPaused] = React.useState(true)
  const [muted, setMuted] = React.useState(Boolean(initialMuted))
  const [volume, setVolume] = React.useState(1)
  const [currentTime, setCurrentTime] = React.useState(0)
  const [duration, setDuration] = React.useState(0)
  const [capturingFrame, setCapturingFrame] = React.useState(false)

  const syncTime = React.useCallback((video: HTMLVideoElement) => {
    setCurrentTime(Number.isFinite(video.currentTime) ? video.currentTime : 0)
    setDuration(Number.isFinite(video.duration) ? video.duration : 0)
  }, [])

  React.useEffect(() => () => videoRef.current?.pause(), [])

  const togglePlayback = React.useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }, [])

  const stopGesture = React.useCallback((event: React.SyntheticEvent) => event.stopPropagation(), [])

  return (
    <div
      className={cn('relative flex h-full w-full min-h-0 items-center justify-center overflow-hidden bg-transparent', containerClassName)}
      data-oxlyc-video-player="true"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onDoubleClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onVideoDoubleClick?.()
      }}
    >
      <video
        {...videoProps}
        ref={videoRef}
        src={src}
        muted={initialMuted}
        className={cn('block h-full w-full bg-transparent object-contain select-none', className)}
        aria-label={title}
        onClick={(event) => {
          onClick?.(event)
          if (event.defaultPrevented || event.button !== 0) return
          togglePlayback()
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          if (event.defaultPrevented || event.button !== 0 || !onBlankPointerDown) return
          const video = event.currentTarget
          const rect = video.getBoundingClientRect()
          if (!video.videoWidth || !video.videoHeight || !rect.width || !rect.height) return
          const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight)
          const renderedWidth = video.videoWidth * scale
          const renderedHeight = video.videoHeight * scale
          const left = rect.left + (rect.width - renderedWidth) / 2
          const top = rect.top + (rect.height - renderedHeight) / 2
          const insideRenderedVideo =
            event.clientX >= left &&
            event.clientX <= left + renderedWidth &&
            event.clientY >= top &&
            event.clientY <= top + renderedHeight
          if (!insideRenderedVideo) onBlankPointerDown(event)
        }}
        onLoadedMetadata={(event) => {
          syncTime(event.currentTarget)
          onLoadedMetadata?.(event)
        }}
        onLoadedData={(event) => {
          syncTime(event.currentTarget)
          onLoadedData?.(event)
        }}
        onPlay={(event) => {
          setPaused(false)
          onPlay?.(event)
        }}
        onPause={(event) => {
          setPaused(true)
          onPause?.(event)
        }}
        onTimeUpdate={(event) => {
          syncTime(event.currentTarget)
          onTimeUpdate?.(event)
        }}
        onDurationChange={(event) => {
          syncTime(event.currentTarget)
          onDurationChange?.(event)
        }}
        onVolumeChange={(event) => {
          setMuted(event.currentTarget.muted)
          setVolume(event.currentTarget.volume)
          onVolumeChange?.(event)
        }}
      />

      {paused ? (
        <button
          type="button"
          className={cn(
            'absolute left-1/2 top-1/2 z-[2] grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/10',
            'bg-oxlyc-media-surface/60 text-white/95 shadow-md backdrop-blur-sm transition hover:scale-[1.03] hover:bg-oxlyc-media-surface/75',
            large ? 'size-14' : 'size-11',
          )}
          aria-label={t('timelinePreview.play')}
          title={t('timelinePreview.play')}
          onPointerDown={stopGesture}
          onClick={(event) => {
            event.stopPropagation()
            togglePlayback()
          }}
        >
          <IconPlayerPlayFilled size={large ? 24 : 19} className="translate-x-px" aria-hidden="true" />
        </button>
      ) : null}

      <div
        className={cn(
          'absolute z-[3] flex items-center rounded-full border border-white/[0.09]',
          'bg-oxlyc-media-surface/55 text-white shadow-[0_3px_14px_rgba(0,0,0,0.18)] backdrop-blur-md transition-all duration-150',
          large ? 'inset-x-4 bottom-4 h-10 gap-2 px-3' : 'inset-x-3 bottom-2 h-7 gap-1 px-2',
          hovered || controlsFocused ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
        )}
        aria-label={t('timelinePreview.controls')}
        onFocusCapture={() => setControlsFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setControlsFocused(false)
        }}
        onPointerDown={stopGesture}
        onPointerUp={stopGesture}
        onClick={stopGesture}
        onDoubleClick={stopGesture}
      >
        <button
          type="button"
          className={cn('grid shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/[0.07] hover:text-white', large ? 'size-7' : 'size-5')}
          aria-label={paused ? t('timelinePreview.play') : t('timelinePreview.pause')}
          title={paused ? t('timelinePreview.play') : t('timelinePreview.pause')}
          onClick={togglePlayback}
        >
          {paused ? <IconPlayerPlayFilled size={large ? 13 : 10} aria-hidden="true" /> : <IconPlayerPause size={large ? 16 : 12} stroke={1.5} aria-hidden="true" />}
        </button>
        <OxlycVideoVolumeControl
          muted={muted}
          volume={volume}
          large={large}
          onToggleMuted={() => {
            const video = videoRef.current
            if (video) video.muted = !video.muted
          }}
          onVolumeChange={(nextVolume) => {
            const video = videoRef.current
            if (!video) return
            video.volume = nextVolume
            video.muted = nextVolume === 0
          }}
        />
        <span className={cn('shrink-0 select-none font-normal tabular-nums tracking-[-0.01em] text-white/55', large ? 'text-caption' : 'text-micro')}>
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.01}
          value={Math.min(currentTime, duration || 0)}
          className="oxlyc-video-player__seek min-w-0 flex-1 cursor-pointer"
          style={{ '--video-progress': `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%` } as React.CSSProperties}
          aria-label={t('generationCommon.audio.progress')}
          onChange={(event) => {
            const video = videoRef.current
            if (!video) return
            video.currentTime = Number(event.currentTarget.value)
            syncTime(video)
          }}
        />
        {onCaptureCurrentFrame ? (
          <div className={cn('ml-1 flex shrink-0 items-center border-l border-white/15', large ? 'h-7 pl-2' : 'h-5 pl-1')}>
            <button
              type="button"
              className={cn(
                'inline-flex shrink-0 items-center rounded-full border-0 font-medium text-white shadow-sm transition-colors cursor-pointer',
                'bg-oxlyc-accent hover:bg-oxlyc-accent-hover disabled:cursor-wait disabled:opacity-65',
                large ? 'h-7 gap-1.5 px-2.5 text-micro' : 'size-5 justify-center',
              )}
              disabled={capturingFrame}
              aria-label={t('generationCommon.imagePreview.captureCurrentFrame')}
              title={t('generationCommon.imagePreview.captureCurrentFrame')}
              onClick={() => {
                if (capturingFrame) return
                const seconds = videoRef.current?.currentTime ?? currentTime
                setCapturingFrame(true)
                void Promise.resolve(onCaptureCurrentFrame(seconds)).finally(() => setCapturingFrame(false))
              }}
            >
              <IconPhotoPlus size={large ? 14 : 11} stroke={1.8} aria-hidden="true" />
              {large ? (
                <span>{capturingFrame
                  ? t('generationCommon.imagePreview.capturingCurrentFrame')
                  : t('generationCommon.imagePreview.captureCurrentFrame')}</span>
              ) : null}
            </button>
          </div>
        ) : null}
        {trailingControl ? (
          <div className={cn('ml-1 flex shrink-0 items-center border-l border-white/15', large ? 'h-7 pl-2' : 'h-5 pl-1')}>
            {trailingControl}
          </div>
        ) : null}
      </div>
    </div>
  )
}
