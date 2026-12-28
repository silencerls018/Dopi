import React from 'react'
import { DRAG_ISOLATION_TRIAL } from '../components/dragIsolationTrial'
import { IconPlayerPause, IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { useVideoPlaybackHeal } from '../../../media/useVideoPlaybackHeal'
import { VideoPlaybackStatusOverlay } from '../../../media/VideoPlaybackStatusOverlay'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { DeferredNodeVideo, type DeferredNodeVideoProps } from './DeferredNodeMedia'
import { claimExclusiveVideoPlayback } from './videoPlaybackExclusivity'
import { OxlycVideoVolumeControl } from '../../../media/OxlycVideoPlayer'

const VIDEO_HOVER_INTENT_MS = 120

// 画布节点的播放守卫：行为内核在 useVideoPlaybackHeal（各播放面共用的单一真相源），
// 这里只补节点独有的一件事——自愈成功后把新 URL 写回节点，让修复结果跟着项目存盘。
// src 由 rawUrl 派生（自愈后要能换地址），调用方不再自己传——否则两处真相源会在自愈那一刻打架。
type Props = Omit<DeferredNodeVideoProps, 'src'> & {
  nodeId: string
  /** Keep the previous frame during regeneration without covering generation status with playback controls. */
  generating?: boolean
  /** 节点 result.url 原值（诊断探针与自愈都要原始 URL，不要 buildVideoPlaybackUrl 之后的）。 */
  rawUrl: string
}

function formatVideoTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const wholeSeconds = Math.floor(seconds)
  const minutes = Math.floor(wholeSeconds / 60)
  const remainder = wholeSeconds % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

export function NodeVideoPlaybackGuard({
  nodeId,
  generating = false,
  rawUrl,
  controls: _nativeControls,
  muted: initialMuted = true,
  onError,
  onLoadedMetadata,
  onLoadedData,
  onPlay,
  onPause,
  onTimeUpdate,
  onDurationChange,
  onVolumeChange,
  ...rest
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  React.useEffect(() => {
    if (DRAG_ISOLATION_TRIAL) videoRef.current?.pause()
  }, [])
  const hoverPlayTimerRef = React.useRef<number | null>(null)
  const cancelHoverPlay = React.useCallback(() => {
    if (hoverPlayTimerRef.current !== null) window.clearTimeout(hoverPlayTimerRef.current)
    hoverPlayTimerRef.current = null
  }, [])
  const [hovered, setHovered] = React.useState(false)
  const [paused, setPaused] = React.useState(true)
  const [muted, setMuted] = React.useState(Boolean(initialMuted))
  const [volume, setVolume] = React.useState(1)
  const [currentTime, setCurrentTime] = React.useState(0)
  const [duration, setDuration] = React.useState(0)
  const persistHealedUrl = React.useCallback(
    (healedUrl: string) => {
      const state = useGenerationCanvasStore.getState()
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (node?.result) state.updateNode(nodeId, { result: { ...node.result, url: healedUrl } })
    },
    [nodeId],
  )
  const heal = useVideoPlaybackHeal({ rawUrl, onHealed: persistHealedUrl })

  const syncTime = React.useCallback((video: HTMLVideoElement) => {
    setCurrentTime(Number.isFinite(video.currentTime) ? video.currentTime : 0)
    setDuration(Number.isFinite(video.duration) ? video.duration : 0)
  }, [])

  const togglePlayback = React.useCallback(() => {
    if (generating) return
    cancelHoverPlay()
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      claimExclusiveVideoPlayback(video)
      setMuted(false)
      void video.play().catch(() => {})
    } else {
      video.pause()
    }
  }, [cancelHoverPlay, generating])

  const toggleMuted = React.useCallback(() => {
    cancelHoverPlay()
    const video = videoRef.current
    if (!video) return
    video.muted = !video.muted
    setMuted(video.muted)
  }, [cancelHoverPlay])

  const stopNodeGesture = React.useCallback((event: React.SyntheticEvent) => {
    event.stopPropagation()
  }, [])

  const handlePointerEnter = React.useCallback(() => {
    // Chromium can emit another enter when the button or SVG under the
    // pointer is replaced. One physical hover must schedule only one preview.
    if (DRAG_ISOLATION_TRIAL || hovered) return
    setHovered(true)
    if (generating) return
    cancelHoverPlay()
    hoverPlayTimerRef.current = window.setTimeout(() => {
      hoverPlayTimerRef.current = null
      const video = videoRef.current
      if (!video?.paused) return
      if (video.closest('.generation-canvas-v2__stage')?.getAttribute('data-dragging') === 'true') return
      video.muted = true
      setMuted(true)
      void video.play().catch(() => {})
    }, VIDEO_HOVER_INTENT_MS)
  }, [cancelHoverPlay, generating, hovered])

  const handlePointerLeave = React.useCallback(() => {
    if (DRAG_ISOLATION_TRIAL) return
    setHovered(false)
    cancelHoverPlay()
    const video = videoRef.current
    if (!video) return
    video.pause()
    try {
      video.currentTime = 0
      syncTime(video)
    } catch {
      // Metadata may not be ready yet, in which case there is nothing to rewind.
    }
  }, [cancelHoverPlay, syncTime])

  React.useEffect(() => cancelHoverPlay, [cancelHoverPlay])

  React.useLayoutEffect(() => {
    if (!generating) return
    // Cancel even a hover preview queued just before generation starts.
    cancelHoverPlay()
    videoRef.current?.pause()
    setPaused(true)
  }, [cancelHoverPlay, generating])

  return (
    <div
      className={cn('relative h-full w-full min-h-0 overflow-hidden')}
      data-node-video-player="true"
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDownCapture={cancelHoverPlay}
    >
      <DeferredNodeVideo
        {...rest}
        autoPlay={DRAG_ISOLATION_TRIAL || generating ? false : rest.autoPlay}
        ref={videoRef}
        src={heal.playbackUrl}
        muted={initialMuted}
        onError={(event) => {
          onError?.(event)
          heal.onError(event)
        }}
        onLoadedMetadata={(event) => {
          heal.onLoadedMetadata(event)
          syncTime(event.currentTarget)
          onLoadedMetadata?.(event)
        }}
        onLoadedData={(event) => {
          syncTime(event.currentTarget)
          onLoadedData?.(event)
        }}
        onPlay={(event) => {
          if (generating) {
            event.currentTarget.pause()
            return
          }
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

      {!generating && paused ? (
        <button
          type="button"
          className={cn(
            'absolute left-1/2 top-1/2 z-[2] grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/10',
            'bg-oxlyc-media-surface/60 text-white/95 shadow-md backdrop-blur-sm transition hover:scale-[1.03] hover:bg-oxlyc-media-surface/75',
          )}
          aria-label={t('timelinePreview.play')}
          title={t('timelinePreview.play')}
          onPointerDown={stopNodeGesture}
          onPointerUp={stopNodeGesture}
          onClick={(event) => {
            event.stopPropagation()
            togglePlayback()
          }}
        >
          <IconPlayerPlayFilled size={19} className="translate-x-px" aria-hidden="true" />
        </button>
      ) : null}

      {!generating ? <div
        className={cn(
          'absolute inset-x-3 bottom-2 z-[3] flex h-7 items-center gap-1 rounded-full border border-white/[0.09] px-2',
          'bg-oxlyc-media-surface/55 text-white shadow-[0_3px_14px_rgba(0,0,0,0.18)] backdrop-blur-md transition-all duration-150',
          hovered ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
        )}
        aria-label={t('timelinePreview.controls')}
        onPointerDown={stopNodeGesture}
        onPointerUp={stopNodeGesture}
        onClick={stopNodeGesture}
        onDoubleClick={stopNodeGesture}
      >
        <button
          type="button"
          className="grid size-5 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/[0.07] hover:text-white"
          aria-label={paused ? t('timelinePreview.play') : t('timelinePreview.pause')}
          title={paused ? t('timelinePreview.play') : t('timelinePreview.pause')}
          onClick={togglePlayback}
        >
          {paused ? <IconPlayerPlayFilled size={10} aria-hidden="true" /> : <IconPlayerPause size={12} stroke={1.5} aria-hidden="true" />}
        </button>
        <OxlycVideoVolumeControl
          muted={muted}
          volume={volume}
          onToggleMuted={toggleMuted}
          onVolumeChange={(nextVolume) => {
            cancelHoverPlay()
            const video = videoRef.current
            if (!video) return
            video.volume = nextVolume
            video.muted = nextVolume === 0
          }}
        />
        <span className="shrink-0 select-none text-micro font-normal tabular-nums tracking-[-0.01em] text-white/55">
          {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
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
      </div> : null}
      {!generating ? <VideoPlaybackStatusOverlay healingText={heal.healingText} failureText={heal.failureText} /> : null}
    </div>
  )
}
