import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignButton, DesignModal, DesignNumberInput, DesignTextInput } from '../../design'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { nodeTitleFromFileName } from '../generationCanvas/model/nodeTitleFromFileName'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { AudioTrimTimeline } from './AudioTrimTimeline'
import { audioTrimTime } from './audioTrimTime'
import type { AssetRef } from './assetTypes'
import './audioTrimDialog.css'

const seconds = (value: number | string) => value === '' ? NaN : Number(value)

/** Own Space before focused buttons/sliders can act; text editing keeps native keys. */
function consumePlaybackSpace(event: React.KeyboardEvent): boolean {
  if ((event.code !== 'Space' && event.key !== ' ') || event.nativeEvent.isComposing
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return false
  event.preventDefault()
  event.stopPropagation()
  return true
}

export function AudioTrimDialog({ asset, projectId, onClose, onSaved }: {
  asset: AssetRef; projectId: string; onClose: () => void; onSaved: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const label = (key: string) => t(`assetLibrary.trim.${key}`)
  const media = React.useRef<HTMLAudioElement>(null)
  const request = React.useRef<string | null>(null), alive = React.useRef(true)
  const initialized = React.useRef(false)
  const [duration, setDuration] = React.useState(0)
  const [range, setRange] = React.useState<[number | string, number | string]>([0, 0])
  const [name, setName] = React.useState<string>(() => t('assetLibrary.trim.defaultName', {
    name: asset.source === 'project' ? nodeTitleFromFileName(asset.name, 'audio') : asset.name,
  }))
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('')
  const [playing, setPlaying] = React.useState(false), [cancelled, setCancelled] = React.useState(false)
  const cancelRequested = React.useRef(false)
  const start = seconds(range[0]), end = seconds(range[1])
  const valid = duration > 0 && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= duration && end - start >= .01 - 1e-9
  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (request.current) void getDesktopBridge()?.audio?.cancelTrim(request.current).catch(() => {})
    }
  }, [])
  React.useEffect(() => {
    const audio = media.current
    if (!audio) return
    let frame = 0
    const tick = () => {
      if (audio.currentTime >= end) { audio.pause(); audio.currentTime = end; return }
      if (!audio.paused) frame = requestAnimationFrame(tick)
    }
    const play = () => {
      if (!valid || busy) { audio.pause(); return }
      if (audio.currentTime < start || audio.currentTime >= end) audio.currentTime = start
      setPlaying(true)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    }
    const pause = () => { setPlaying(false); cancelAnimationFrame(frame) }
    const seek = () => { if (!audio.paused && (audio.currentTime < start || audio.currentTime >= end)) audio.pause() }
    const timeUpdate = () => { if (!audio.paused && audio.currentTime >= end) { audio.pause(); audio.currentTime = end } }
    audio.addEventListener('play', play); audio.addEventListener('pause', pause); audio.addEventListener('seeking', seek)
    audio.addEventListener('timeupdate', timeUpdate)
    return () => {
      cancelAnimationFrame(frame)
      audio.removeEventListener('play', play); audio.removeEventListener('pause', pause); audio.removeEventListener('seeking', seek)
      audio.removeEventListener('timeupdate', timeUpdate)
    }
  }, [valid, start, end, busy])
  const changeRange = (value: typeof range) => { media.current?.pause(); setRange(value); setError('') }
  const preview = async (restart = true) => {
    if (!media.current || !valid || busy) return
    if (!media.current.paused) { media.current.pause(); return }
    if (restart || media.current.currentTime < start || media.current.currentTime >= end) media.current.currentTime = start
    try { await media.current.play() } catch { setError(label('playFailed')) }
  }
  const cancel = async () => {
    if (!request.current) { onClose(); return }
    cancelRequested.current = true; setCancelled(true)
    try { await getDesktopBridge()?.audio?.cancelTrim(request.current) }
    catch { cancelRequested.current = false; setCancelled(false); setError(label('cancelFailed')) }
  }
  const save = async () => {
    if (!valid || !name.trim() || request.current) return
    const api = getDesktopBridge()?.audio
    if (!api?.trim) { setError(label('unavailable')); return }
    media.current?.pause()
    request.current = crypto.randomUUID()
    cancelRequested.current = false
    setCancelled(false); setBusy(true); setError('')
    try {
      await api.trim({ requestId: request.current, projectId, sourceUrl: asset.renderUrl,
        name: name.trim(), startSeconds: start, endSeconds: end, audioTag: asset.audioTag })
      if (alive.current) { onSaved(); toast(label('saved'), 'success'); onClose() }
    } catch (reason) {
      if (alive.current) {
        if (cancelRequested.current) onClose()
        else setError(`${label('failed')} ${reason instanceof Error ? reason.message : String(reason)}`)
      }
    } finally {
      request.current = null
      if (alive.current) setBusy(false)
    }
  }
  return <DesignModal className="audio-trim-modal" opened onClose={() => { if (!busy) onClose() }}
    title={<span className="audio-trim-heading"><DotMatrixIcon name="cutout" size={20} />{label('title')}</span>} centered size={800} zIndex={10000}
    closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} onKeyDown={event => event.stopPropagation()}
    onKeyDownCapture={event => { if (consumePlaybackSpace(event) && !event.repeat) void preview(false) }}
    onKeyUpCapture={event => { consumePlaybackSpace(event) }}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div className="audio-trim-dialog" data-audio-trim-dialog data-canvas-pointer-lock="true" data-canvas-wheel-lock="true">
      <div className="audio-trim-source">
        <div className="audio-trim-file-icon"><DotMatrixIcon name="media-audio" size={22} /></div>
        <div className="audio-trim-file"><strong title={asset.name}>{asset.name}</strong><span>{label('dragHint')}</span></div>
        <div className="audio-trim-total"><span>{label('originalLength')}</span><time>{audioTrimTime(duration)}</time></div>
      </div>
      <AudioTrimTimeline duration={duration} start={start} end={end} disabled={duration < .01 || busy} onChange={changeRange}>
        <div className="audio-trim-preview">
        <AudioWaveformPlayer url={asset.renderUrl} title={asset.name} showTitle={false} waveformHeight={128} mediaRef={media} mediaProps={{ preload: 'metadata',
          onLoadedMetadata: event => {
            const value = event.currentTarget.duration
            if (Number.isFinite(value) && value > 0) {
              setDuration(value)
              if (!initialized.current) { initialized.current = true; setRange([0, value]) }
            }
            else setError(label('readFailed'))
          }, onError: () => setError(label('readFailed')) }} />
        </div>
      </AudioTrimTimeline>
      <div className="audio-trim-times">
        <DesignNumberInput label={label('start')} value={range[0]} onChange={value => changeRange([value, range[1]])} min={0} max={duration} step={.01} decimalScale={3} clampBehavior="none" disabled={!duration || busy} />
        <DesignNumberInput label={label('end')} value={range[1]} onChange={value => changeRange([range[0], value])} min={0} max={duration} step={.01} decimalScale={3} clampBehavior="none" disabled={!duration || busy} />
        <div className="audio-trim-kept"><span>{label('selection')}</span><strong>{valid ? (end - start).toFixed(3) : '—'}<small> s</small></strong></div>
      </div>
      <div className="audio-trim-transport">
        <DesignButton className="audio-trim-listen" title={label('spaceHint')} aria-keyshortcuts="Space" disabled={!valid || busy} leftSection={<DotMatrixIcon name={playing ? 'pause' : 'preview'} size={16} />} onClick={() => void preview()}>{label(playing ? 'pause' : 'preview')}</DesignButton>
        <DesignButton variant="subtle" className="audio-trim-reset" disabled={!duration || busy} leftSection={<DotMatrixIcon name="rotate-left" size={16} />} onClick={() => changeRange([0, duration])}>{label('reset')}</DesignButton>
        {!valid && <span className="audio-trim-range-status" role="status">{duration ? label('invalidRange') : label('loading')}</span>}
      </div>
      <div className="audio-trim-output">
        <DesignTextInput label={label('name')} value={name} maxLength={90} onChange={event => setName(event.currentTarget.value)} disabled={busy}
          rightSection={<span className="audio-trim-extension">.wav</span>} rightSectionWidth={52} />
      </div>
      {error && <p role="alert" className="audio-trim-error">{error}</p>}
      <div className="audio-trim-actions">
        <span className="audio-trim-preserved" title={label('hint')}><DotMatrixIcon name="lock" size={14} />{label('preserved')}</span>
        <DesignButton variant="subtle" disabled={cancelled} onClick={() => void cancel()}>{label(cancelled ? 'cancelling' : 'cancel')}</DesignButton>
        <DesignButton className="audio-trim-save" variant="filled" loading={busy} disabled={!valid || !name.trim()} leftSection={<DotMatrixIcon name="check" size={16} />} onClick={() => void save()}>{label(busy ? 'saving' : 'save')}</DesignButton>
      </div>
    </div>
  </DesignModal>
}
