import { uiText } from '../../electron/i18n/uiText'
import React from 'react'
import { IconPlayerPlayFilled, IconPlayerPause, IconVolume, IconVolumeOff, IconMaximize } from '@tabler/icons-react'
import type WaveSurfer from 'wavesurfer.js'
import { AUDIO_WAVEFORM_POINT_LIMIT, cachedAudioWaveform, cacheAudioWaveform } from './audioWaveformCache'
import { queueAudioWaveform } from './audioWaveformQueue'
import './audioWaveformPlayer.css'

const players = new Set<HTMLAudioElement>()
type Props = {
  url: string; title: string; autoPlay?: boolean; duration?: number; showTitle?: boolean
  canvasDrag?: boolean
  waveformHeight?: number
  titleEditor?: React.ReactNode
  onPreview?: () => void
  mediaRef?: React.RefObject<HTMLAudioElement>
  mediaProps?: Pick<React.AudioHTMLAttributes<HTMLAudioElement>, 'preload' | 'onLoadedMetadata' | 'onError' | 'onTimeUpdate'>
}
const time = (value: number) => Number.isFinite(value) && value >= 0 ? `${Math.floor(value / 60)}:${Math.floor(value % 60).toString().padStart(2, '0')}` : '--:--'
/** One centered waveform is both the volume overview and the seek control. */
export function AudioWaveformPlayer(props: Props): JSX.Element { return <AudioWaveformSession key={props.url} {...props} /> }
function AudioWaveformSession({ url, title, autoPlay = false, duration: knownDuration = 0, showTitle = true, canvasDrag = false, waveformHeight = 32, titleEditor, onPreview, mediaRef, mediaProps }: Props): JSX.Element {
  const ownAudio = React.useRef<HTMLAudioElement>(null), audio = mediaRef || ownAudio
  const container = React.useRef<HTMLDivElement>(null), waveform = React.useRef<WaveSurfer>()
  const fallbackPointer = React.useRef<number | null>(null)
  const [requested, setRequested] = React.useState(false)
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'ready' | 'error' | 'long'>('idle')
  const [playing, setPlaying] = React.useState(false), [muted, setMuted] = React.useState(false)
  const [duration, setDuration] = React.useState(() => knownDuration || cachedAudioWaveform(url)?.duration || 0), [currentTime, setCurrentTime] = React.useState(0)
  const [playError, setPlayError] = React.useState(false), [metadataReady, setMetadataReady] = React.useState(false)
  React.useEffect(() => {
    const media = audio.current!
    if (media.getAttribute('src') !== url) media.src = url
    players.add(media)
    return () => { players.delete(media); media.pause(); media.removeAttribute('src'); media.load() }
  }, [url, audio])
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
    void import('wavesurfer.js').then(({ default: Wave }) => {
      if (disposed) return
      wave = Wave.create({ container: element, media, url, height: waveformHeight, waveColor: '#758388', progressColor: '#9cc5ba',
        cursorColor: '#9cc5ba', cursorWidth: 1, barWidth: 2, barGap: 2, barRadius: 1, sampleRate: 8000,
        normalize: false, interact: !canvasDrag, dragToSeek: canvasDrag ? false : { debounceTime: 0 },
        // A placeholder prevents the constructor from fetching outside the decode queue.
        ...(cached || { peaks: [new Float32Array(1)], duration: media.duration }) })
      waveform.current = wave
      let started = false
      wave.on('ready', () => {
        if (disposed || started) return
        started = true
        if (cached) { setDuration(cached.duration); setStatus('ready'); return }
        void queueAudioWaveform(async () => {
          if (disposed || !wave) return
          let value = cachedAudioWaveform(url)
          if (!value) {
            await wave.load(url)
            if (disposed) return
            value = cacheAudioWaveform(url, wave.exportPeaks({ channels: 2, maxLength: AUDIO_WAVEFORM_POINT_LIMIT }), wave.getDuration())
          }
          // Drop the full AudioBuffer before the next decode; native playback is unchanged.
          await wave.load(url, value.peaks, value.duration)
          if (!disposed) { setDuration(value.duration); setStatus('ready') }
        }).catch(() => { if (!disposed) setStatus('error') })
      })
      wave.on('interaction', seconds => { if (!disposed) setCurrentTime(seconds) })
      wave.on('error', () => { if (!disposed) setStatus('error') })
    }).catch(() => { if (!disposed) setStatus('error') })
    return () => { disposed = true; waveform.current = undefined; wave?.destroy() }
  }, [requested, url, metadataReady, audio, canvasDrag, waveformHeight])
  const toggle = () => {
    const media = audio.current!
    if (!media.paused) media.pause()
    else { setPlayError(false); void media.play().catch(() => setPlayError(true)) }
  }
  const seek = (seconds: number) => {
    if (!audio.current || !duration) return
    const next = Math.max(0, Math.min(duration, seconds))
    if (status === 'ready' && waveform.current) waveform.current.setTime(next)
    else audio.current.currentTime = next
    setCurrentTime(next)
  }
  const fallbackSeek = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    if (box.width) seek((event.clientX - box.left) / box.width * duration)
  }
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0
  return <div className="audio-waveform-player" data-waveform-status={status} data-audio-playing={playing} data-audio-node-drag={canvasDrag || undefined}
    onPointerDown={event => { if (!canvasDrag && (event.target as Element).closest('button, .audio-waveform-track')) event.stopPropagation() }}
    onClick={event => { if ((event.target as Element).closest('button, .audio-waveform-track')) event.stopPropagation() }}
    onDoubleClick={event => { if ((event.target as Element).closest('button, .audio-waveform-track')) event.stopPropagation() }}
    onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation() }}>
    <button type="button" className="audio-waveform-toggle" onClick={toggle} aria-label={`${playing ? '暂停' : '播放'} ${title}`}>
      {playing ? <IconPlayerPause size={15} /> : <IconPlayerPlayFilled size={15} />}
    </button>
    <div className="audio-waveform-main">
      <div className="audio-waveform-caption">{showTitle && (titleEditor ?? <span className="audio-waveform-name" title={title}>{title}</span>)}
        <span className="audio-waveform-time">{time(currentTime)}<span> / {duration ? time(duration) : '--:--'}</span></span>
      </div>
      <div className="audio-waveform-track" role="slider" tabIndex={0} data-canvas-pointer-lock={canvasDrag ? undefined : 'true'} data-board-controls="true"
        title={canvasDrag ? uiText('clickToSeekHoldAndDragTheAudio') : undefined}
        aria-label={uiText('playbackProgress', { value1: title })} aria-valuemin={0} aria-valuemax={duration || 0} aria-valuenow={currentTime}
        aria-valuetext={`${time(currentTime)} / ${time(duration)}`} aria-disabled={!duration} aria-orientation="horizontal"
        onKeyDown={event => {
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? duration : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? currentTime + 5 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? currentTime - 5 : null
          if (next !== null) { event.preventDefault(); seek(next) }
        }}
        onPointerDown={event => {
          if (event.button !== 0) return
          if (canvasDrag) { event.currentTarget.focus({ preventScroll: true }); return }
          // Prevent HTML drag-and-drop on asset rows while keeping WaveSurfer's pointer stream.
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          // Ready waveforms use WaveSurfer's own pointer handling, including dragging outside the bar.
          if (status === 'ready' || !duration) return
          fallbackPointer.current = event.pointerId
          event.currentTarget.setPointerCapture(event.pointerId); fallbackSeek(event)
        }}
        onClick={canvasDrag ? event => { if (event.detail > 0) fallbackSeek(event) } : undefined}
        onPointerMove={event => { if (fallbackPointer.current === event.pointerId) { event.stopPropagation(); fallbackSeek(event) } }}
        onPointerUp={event => { if (fallbackPointer.current === event.pointerId) { fallbackSeek(event); fallbackPointer.current = null; event.currentTarget.releasePointerCapture(event.pointerId) } }}
        onPointerCancel={() => { fallbackPointer.current = null }}>
        <div ref={container} className="audio-waveform-display" aria-label={uiText('volumeWaveform', { value1: title })} />
        {status !== 'ready' && <div className="audio-waveform-baseline"><i style={{ width: `${progress * 100}%` }} /></div>}
      </div>
    </div>
    <div className="audio-waveform-tools">
      <button type="button" className="audio-waveform-mute" aria-label={muted ? uiText('unmute') : uiText('mute')} onClick={() => { if (audio.current) audio.current.muted = !muted }}>
        {muted ? <IconVolumeOff size={16} /> : <IconVolume size={16} />}
      </button>
      {onPreview && <button type="button" className="audio-waveform-preview" aria-label={uiText('preview', { value1: title })} onClick={onPreview}><IconMaximize size={14} /></button>}
    </div>
    <audio ref={audio} src={url} autoPlay={autoPlay} preload={mediaProps?.preload || 'none'} aria-label={uiText('audio2', { value1: title })}
      onLoadedMetadata={event => { const seconds = event.currentTarget.duration; if (Number.isFinite(seconds)) setDuration(seconds); setMetadataReady(true); mediaProps?.onLoadedMetadata?.(event) }}
      onTimeUpdate={event => { setCurrentTime(event.currentTarget.currentTime); mediaProps?.onTimeUpdate?.(event) }}
      onPlay={event => { for (const player of players) if (player !== event.currentTarget) player.pause(); setPlaying(true); setRequested(true); setPlayError(false) }}
      onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onVolumeChange={event => setMuted(event.currentTarget.muted)}
      onError={event => { setPlayError(true); mediaProps?.onError?.(event) }} />
    {(playError || status === 'loading' || status === 'error' || status === 'long') && <span className="audio-waveform-notice" role="status">
      {playError ? uiText('couldNotReadTheAudioFile') : status === 'loading' ? uiText('loadingWaveform') : status === 'long' ? uiText('longAudioUseTheSeekBar') : uiText('waveformUnavailablePlaybackStillAvailable')}
    </span>}
  </div>
}
