import { uiText } from '../../electron/i18n/uiText'
import React from 'react'
import { IconPlayerPlayFilled, IconPlayerPause, IconVolume, IconVolumeOff, IconMaximize } from '@tabler/icons-react'
import type WaveSurfer from 'wavesurfer.js'
import { AUDIO_WAVEFORM_POINT_LIMIT, cachedAudioWaveform, cacheAudioWaveform } from './audioWaveformCache'
import { queueAudioWaveform } from './audioWaveformQueue'
import { attachPlaybackTide, loadPlaybackWaveform } from './audioTidePlayback'
import { audioTidePalette } from './audioTidePalette'
import type { TidePalette } from '../../resources/music-workbench/local-player/ui/strip.mjs'
import { attachWaveformAudio, pauseOtherWaveformPlayers, playWaveformAudio } from './audioWaveformSession'
import { canvasDragExceededThreshold } from '../workbench/generationCanvas/components/canvasPointerGestureModel'
import { AUDIO_SPECTRUM, drawStripWaveform, stripColors } from './audioStripWaveform'
import { scanEdgeSilence, type SilenceScan } from './audioSilence'
import './audioWaveformPlayer.css'

type Props = {
  url: string; title: string; autoPlay?: boolean; duration?: number; showTitle?: boolean
  canvasDrag?: boolean
  canvasActive?: boolean
  onCanvasActivate?: () => void
  canvasTrackRef?: React.Ref<HTMLDivElement>
  paletteKey?: string
  variant?: 'strip' | 'trim' | 'immersive'
  onSilenceScan?: (result: SilenceScan) => void
  titleEditor?: React.ReactNode
  actions?: React.ReactNode
  trackOverlay?: React.ReactNode
  onPreview?: () => void
  mediaRef?: React.RefObject<HTMLAudioElement | null>
  mediaProps?: Pick<React.AudioHTMLAttributes<HTMLAudioElement>, 'preload' | 'onLoadedMetadata' | 'onError' | 'onTimeUpdate'>
}
const time = (value: number) => Number.isFinite(value) && value >= 0 ? `${Math.floor(value / 60)}:${Math.floor(value % 60).toString().padStart(2, '0')}` : '--:--'
// A pair of tapered highlights travel at the same speed along both long edges and the corners.
// pathLength is normalized so changing the zoom or strip width doesn't change the timing.
const DragGlow = React.memo(function DragGlow({ palette }: { palette?: TidePalette }) {
  const id = React.useId()
  return <svg className="audio-waveform-glow" aria-hidden="true" fill="none">
    <defs>
      <linearGradient id={id}>
        {AUDIO_SPECTRUM.map(([offset, color], index) => <stop key={offset} offset={offset}
          stopColor={palette ? `light-dark(${palette.light[index]}, ${palette.dark[index]})` : color} />)}
      </linearGradient>
    </defs>
    <g stroke={`url(#${id})`} strokeLinecap="round">
      {[320, 232, 158, 92, 44, 14].map((length, i) =>
        <rect key={length} width="100%" height="100%" rx="17" pathLength="1000"
          strokeWidth={1 + i * .16} strokeOpacity={.12 + i * .12}
          strokeDasharray={`0 ${500 - length} ${length} 0`} />)}
      <rect width="100%" height="100%" rx="17" pathLength="1000"
        stroke="var(--audio-pin)" strokeWidth="1.6" strokeDasharray="0 494 6 0" />
    </g>
  </svg>
})

/** One centered waveform is both the volume overview and the seek control. */
export function AudioWaveformPlayer(props: Props): React.JSX.Element { return <AudioWaveformSession key={props.url} {...props} /> }
function AudioWaveformSession({ url, title, autoPlay = false, duration: knownDuration = 0, showTitle = true, canvasDrag = false, canvasActive, onCanvasActivate, canvasTrackRef, paletteKey, variant = 'strip', onSilenceScan, titleEditor, actions, trackOverlay, onPreview, mediaRef, mediaProps }: Props): React.JSX.Element {
  const strip = variant !== 'trim'
  const immersive = variant === 'immersive'
  const palette = strip && paletteKey ? audioTidePalette(paletteKey) : undefined
  const paletteStyle = React.useMemo(() => palette ? {
    '--audio-pigment': `linear-gradient(125deg, ${palette.dark.join(',')})`,
    '--audio-accent': `light-dark(${palette.light[1]}, ${palette.dark[2]})`,
    '--audio-tint': 'color-mix(in srgb, var(--audio-accent) 16%, transparent)',
  } as React.CSSProperties : undefined, [palette])
  const tideCanvas = React.useRef<HTMLCanvasElement>(null)
  const ownAudio = React.useRef<HTMLAudioElement>(null), audio = mediaRef || ownAudio
  const container = React.useRef<HTMLDivElement>(null), waveform = React.useRef<WaveSurfer>(undefined)
  const hoverTime = React.useRef<HTMLSpanElement>(null)
  const seekPointer = React.useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const pendingFraction = React.useRef<number | null>(null)
  const [requested, setRequested] = React.useState(false)
  // The perimeter effect is only visible under the pointer. Avoid a hidden SVG
  // tree per untouched card when a whole board is shown, selected or removed.
  const [glowMounted, setGlowMounted] = React.useState(false)
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'ready' | 'error' | 'long'>('idle')
  const [playing, setPlaying] = React.useState(false), [muted, setMuted] = React.useState(false)
  const [duration, setDuration] = React.useState(() => knownDuration || cachedAudioWaveform(url)?.duration || 0), [currentTime, setCurrentTime] = React.useState(0)
  const [playError, setPlayError] = React.useState(false), [metadataReady, setMetadataReady] = React.useState(false)
  React.useEffect(() => {
    if (status === 'long' || status === 'error' || playError) onSilenceScan?.({ status: 'unavailable' })
  }, [status, playError, onSilenceScan])
  React.useEffect(() => attachWaveformAudio(audio.current!, url, canvasDrag), [url, audio, canvasDrag])
  React.useLayoutEffect(() => {
    if (canvasActive !== false) return
    pendingFraction.current = null
    if (audio.current && !audio.current.paused) audio.current.pause()
  }, [canvasActive, audio])
  React.useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setRequested(true); observer.disconnect() }
    }, { rootMargin: '80px' })
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [])
  React.useEffect(() => {
    if (!requested || !audio.current || !container.current) return
    const media = audio.current, element = container.current
    let disposed = false, wave: WaveSurfer | undefined
    const cached = cachedAudioWaveform(url)
    if (!cached && media.duration > 30 * 60) { setStatus('long'); return }
    setStatus('loading')
    if (!cached && Number.isNaN(media.duration)) {
      // A play request may fire before metadata. Calling load() then aborts playback.
      if (media.paused) { media.preload = 'metadata'; media.load() }
      return
    }
    if (strip) {
      const controller = new AbortController()
      let detach: (() => void) | undefined
      void loadPlaybackWaveform(url, media.duration, controller.signal).then(value => {
        if (controller.signal.aborted || !tideCanvas.current) return
        detach = attachPlaybackTide(tideCanvas.current, media, value, immersive, palette)
        setDuration(value.duration)
        setStatus('ready')
      }).catch(() => { if (!controller.signal.aborted) setStatus('error') })
      return () => { controller.abort(); detach?.() }
    }
    // The trim editor alone keeps the static, sample-aligned WaveSurfer display.
    void import('wavesurfer.js').then(({ default: Wave }) => {
      if (disposed) return
      wave = Wave.create({ container: element, media, url, height: 128, ...stripColors(element.clientWidth),
        renderFunction: (data, ctx) => drawStripWaveform(data, ctx, true), cursorWidth: 1, sampleRate: 8000,
        normalize: false, interact: false, dragToSeek: false,
        // A placeholder prevents the constructor from fetching outside the decode queue.
        peaks: cached?.peaks || [new Float32Array(1)], duration: cached?.duration ?? media.duration })
      waveform.current = wave
      wave.on('resize', () => wave?.setOptions(stripColors(element.clientWidth)))
      let started = false
      wave.on('ready', () => {
        if (disposed || started) return
        started = true
        if (cached) { setDuration(cached.duration); setStatus('ready'); onSilenceScan?.(scanEdgeSilence(cached)); return }
        void queueAudioWaveform(async () => {
          if (disposed || !wave) return
          let value = cachedAudioWaveform(url)
          if (!value) {
            await wave.load(url)
            if (disposed) return
            const decoded = wave.getDecodedData()
            const seconds = wave.getDuration()
            // Allow for codec padding. The two-channel overview cannot guarantee silence on surround tracks.
            const padding = decoded && decoded.numberOfChannels <= 2 ? Math.abs(decoded.duration - seconds) : Infinity
            value = cacheAudioWaveform(url, wave.exportPeaks({ channels: 2, maxLength: AUDIO_WAVEFORM_POINT_LIMIT, precision: 1e8 }), seconds, padding)
          }
          // Drop the full AudioBuffer before the next decode; native playback is unchanged.
          await wave.load(url, value.peaks, value.duration)
          if (!disposed) { setDuration(value.duration); setStatus('ready'); onSilenceScan?.(scanEdgeSilence(value)) }
        }).catch(() => { if (!disposed) setStatus('error') })
      })
      wave.on('interaction', seconds => { if (!disposed) setCurrentTime(seconds) })
      wave.on('error', () => { if (!disposed) setStatus('error') })
    }).catch(() => { if (!disposed) setStatus('error') })
    return () => { disposed = true; waveform.current = undefined; wave?.destroy() }
  }, [requested, url, metadataReady, audio, immersive, strip, palette, onSilenceScan])
  const play = () => {
    const media = audio.current!
    if (!canvasActive) onCanvasActivate?.()
    if (!media.paused) return
    setPlayError(false)
    void playWaveformAudio(media, canvasDrag).catch(error => {
      // A quick change of selection can pause a still-buffering play request.
      if (error?.name !== 'AbortError' && audio.current === media) setPlayError(true)
    })
  }
  const toggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (canvasDrag && (event.ctrlKey || event.metaKey || event.shiftKey)) return
    if (audio.current?.paused) play()
    else audio.current?.pause()
  }
  const seek = (seconds: number) => {
    if (!audio.current || !duration) return
    const next = Math.max(0, Math.min(duration, seconds))
    if (status === 'ready' && waveform.current) waveform.current.setTime(next)
    else audio.current.currentTime = next
    setCurrentTime(next)
  }
  const position = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return box.width ? Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) : 0
  }
  const seekFraction = (fraction: number) => {
    if (canvasDrag && !audio.current?.readyState) pendingFraction.current = fraction
    seek(fraction * duration)
  }
  const showTime = (fraction: number) => {
    const label = hoverTime.current
    if (!label) return
    label.style.left = `${fraction * 100}%`
    const seconds = fraction * duration
    const ms = Math.round(seconds * 1000)
    label.textContent = strip && !canvasDrag ? time(seconds) : time(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0')
    label.hidden = false
  }
  const hideTime = () => { if (hoverTime.current) hoverTime.current.hidden = true }
  const startPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    seekPointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const trackMovement = (event: React.PointerEvent<HTMLDivElement>) => {
    const pointer = seekPointer.current
    if (pointer?.id === event.pointerId) {
      pointer.moved ||= canvasDragExceededThreshold(pointer.x, pointer.y, event.clientX, event.clientY)
    }
  }
  const finishSeek = (event: React.PointerEvent<HTMLDivElement>) => {
    if (seekPointer.current?.id !== event.pointerId) return
    seekPointer.current = null
    delete event.currentTarget.dataset.seeking
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    hideTime()
  }
  const releasePointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (seekPointer.current?.id !== event.pointerId) return
    trackMovement(event)
    const click = !seekPointer.current.moved
    if (click || event.currentTarget.dataset.seeking) seekFraction(position(event))
    finishSeek(event)
    if (canvasDrag && click) play()
  }
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0
  return <div className="audio-waveform-player" data-audio-strip={strip || undefined} data-waveform-status={status} data-audio-playing={playing} data-audio-node-drag={canvasDrag || undefined}
    data-palette={palette?.id} style={paletteStyle}
    data-audio-immersive={immersive || undefined} data-at-edge={progress === 0 || progress === 1 || undefined}
    onPointerEnter={canvasDrag && !glowMounted ? () => setGlowMounted(true) : undefined}
    onPointerDown={event => { if (!canvasDrag && (event.target as Element).closest('button, .audio-waveform-track')) event.stopPropagation() }}
    onClick={event => { if ((event.target as Element).closest('button, .audio-waveform-track')) event.stopPropagation() }}
    onDoubleClick={event => { if ((event.target as Element).closest('button, .audio-waveform-track')) event.stopPropagation() }}
    onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation() }}>
    {canvasDrag && glowMounted && <DragGlow palette={palette} />}
    <button type="button" className="audio-waveform-toggle" onClick={toggle} aria-label={uiText(playing ? 'audioPauseTrack' : 'audioPlayTrack', { value1: title })}>
      {playing ? <IconPlayerPause size={17} stroke={2.5} /> : <IconPlayerPlayFilled size={17} />}
    </button>
    <div className="audio-waveform-main"
      onPointerDown={event => {
        // Outside the fine seek band a drag belongs to the card, but a click
        // anywhere on the visible waveform still plays the corresponding time.
        if (!canvasDrag || event.target !== event.currentTarget || !event.isPrimary || event.button !== 0 ||
          event.ctrlKey || event.metaKey || event.shiftKey) return
        startPointer(event)
      }}
      onPointerMoveCapture={trackMovement} onPointerUp={releasePointer}
      onPointerCancel={finishSeek} onLostPointerCapture={finishSeek}>
      <div className="audio-waveform-caption">{showTitle && (titleEditor ?? <span className="audio-waveform-name" title={title}>{title}</span>)}
        {canvasDrag && showTitle && <span className="audio-waveform-grip" title={uiText('moveAudioNode')} />}
        <span className="audio-waveform-time"><span>{time(currentTime)}</span>
          {canvasDrag && !showTitle ? <span className="audio-waveform-grip" data-hint={uiText('moveAudioNode')} /> : <i aria-hidden />}
          <span>{duration ? time(duration) : '--:--'}</span></span>
      </div>
      <div ref={canvasTrackRef} className="audio-waveform-track" role="slider" tabIndex={0} data-canvas-pointer-lock={canvasDrag ? undefined : 'true'} data-board-controls="true"
        aria-description={uiText(canvasDrag ? 'playOnCanvasWaveform' : 'seekOnWaveform')}
        aria-label={uiText('playbackProgress', { value1: title })} aria-valuemin={0} aria-valuemax={duration || 0} aria-valuenow={currentTime}
        aria-valuetext={`${time(currentTime)} / ${time(duration)}`} aria-disabled={!duration && !canvasDrag}
        aria-busy={canvasDrag && !duration && !playError || undefined} aria-orientation="horizontal"
        onBlur={event => { delete event.currentTarget.dataset.pointerFocus }}
        onKeyDown={event => {
          delete event.currentTarget.dataset.pointerFocus
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? duration : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? currentTime + 5 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? currentTime - 5 : null
          if (next !== null) { event.preventDefault(); seek(next) }
        }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || (canvasDrag && (event.ctrlKey || event.metaKey || event.shiftKey))) return
          // Own the entire gesture, even if the pointer crosses a node edge while scrubbing.
          // Space and middle-button panning still take precedence in the stage capture handler.
          event.stopPropagation()
          event.preventDefault()
          event.currentTarget.dataset.pointerFocus = 'true'
          event.currentTarget.focus({ preventScroll: true })
          if (!duration && !canvasDrag) return
          if (!canvasActive) onCanvasActivate?.()
          startPointer(event)
          event.currentTarget.dataset.seeking = 'true'
          const fraction = position(event)
          showTime(fraction)
          seekFraction(fraction)
        }}
        onPointerMove={event => {
          if (!event.isPrimary) return
          const seeking = seekPointer.current?.id === event.pointerId
          if (!seeking && (event.pointerType === 'touch' || (canvasDrag && event.buttons))) { hideTime(); return }
          const fraction = position(event)
          if (seeking) { event.stopPropagation(); seekFraction(fraction) }
          showTime(fraction)
        }}
        onPointerLeave={() => { if (seekPointer.current === null) hideTime() }}
        onPointerUp={releasePointer}
        onPointerCancel={finishSeek} onLostPointerCapture={finishSeek}>
        <div ref={container} className="audio-waveform-display" aria-label={uiText('volumeWaveform', { value1: title })}>
          {strip && <canvas className="audio-tide" ref={tideCanvas} aria-hidden="true" />}
        </div>
        {status !== 'ready' && <div className="audio-waveform-baseline"><i style={{ width: `${progress * 100}%` }} /></div>}
        {duration > 0 && !playError && <span ref={hoverTime} className="audio-waveform-hover-time" hidden aria-hidden />}
      </div>
      {trackOverlay}
    </div>
    <div className="audio-waveform-tools">
      <button type="button" className="audio-waveform-mute" aria-label={muted ? uiText('unmute') : uiText('mute')} onClick={() => { if (audio.current) audio.current.muted = !muted }}>
        {muted ? <IconVolumeOff size={16} /> : <IconVolume size={16} />}
      </button>
      {onPreview && <button type="button" className="audio-waveform-preview" aria-label={uiText('preview', { value1: title })} onClick={onPreview}><IconMaximize size={14} /></button>}
      {actions}
    </div>
    <audio ref={audio} src={url} autoPlay={autoPlay} preload={mediaProps?.preload || 'none'} aria-label={uiText('audio2', { value1: title })}
      onLoadedMetadata={event => {
        const media = event.currentTarget
        if (Number.isFinite(media.duration)) {
          setDuration(media.duration)
          if (pendingFraction.current !== null) media.currentTime = media.duration * pendingFraction.current
        }
        pendingFraction.current = null
        setMetadataReady(true)
        mediaProps?.onLoadedMetadata?.(event)
      }}
      onTimeUpdate={event => { setCurrentTime(event.currentTarget.currentTime); mediaProps?.onTimeUpdate?.(event) }}
      onPlay={event => {
        if (event.currentTarget.paused) return
        pauseOtherWaveformPlayers(event.currentTarget)
        setPlaying(true); setRequested(true); setPlayError(false)
      }}
      onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onVolumeChange={event => setMuted(event.currentTarget.muted)}
      onError={event => { setPlayError(true); mediaProps?.onError?.(event) }} />
    {(playError || status === 'loading' || status === 'error' || status === 'long') && <span className="audio-waveform-notice" role="status">
      {playError ? uiText('couldNotReadTheAudioFile') : status === 'loading' ? uiText('loadingWaveform') : status === 'long' ? uiText('longAudioUseTheSeekBar') : uiText('waveformUnavailablePlaybackStillAvailable')}
    </span>}
  </div>
}
