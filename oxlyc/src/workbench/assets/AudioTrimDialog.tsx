import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignButton, DesignModal, DesignNumberInput } from '../../design'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { nextAudioRange, orderedAudioRange } from '../../../resources/music-workbench/local-player/ui/audio-range.mjs'
import type { SilenceScan } from '../../media/audioSilence'
import { announceSavedAudio } from './audioSaveFeedback'
import { DEFAULT_TRIM_AUDIO_TAG } from '../../../electron/audio/audioTrimContract'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { nodeTitleFromFileName } from '../generationCanvas/model/nodeTitleFromFileName'
import { IconArrowBackUp, IconLock, IconPlayerPause, IconPlayerPlayFilled, IconRotate, IconScissors, IconSparkles, IconX } from '@tabler/icons-react'
import { AudioTrimTimeline } from './AudioTrimTimeline'
import { AudioTrimName } from './AudioTrimName'
import { audioTrimTime } from './audioTrimTime'
import type { AssetRef } from './assetTypes'
import './audioTrimDialog.css'

const seconds = (value: number | string) => value === '' ? NaN : Number(value)
const minimumSelection = .01 - 1e-9

/** Own Space before focused buttons/sliders can act; text editing keeps native keys. */
function consumePlaybackSpace(event: React.KeyboardEvent): boolean {
  if ((event.code !== 'Space' && event.key !== ' ') || event.nativeEvent.isComposing
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, .audio-trim-output'))) return false
  event.preventDefault()
  event.stopPropagation()
  return true
}

export function AudioTrimDialog({ asset, projectId, onClose, onSaved }: {
  asset: AssetRef; projectId: string; onClose: () => void; onSaved: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const label = (key: string) => t(`assetLibrary.trim.${key}`)
  const media = React.useRef<HTMLAudioElement>(null)
  const request = React.useRef<string | null>(null), alive = React.useRef(true)
  const initialized = React.useRef(false)
  const [duration, setDuration] = React.useState(0)
  const [range, setRange] = React.useState<[number | string, number | string]>([0, 0])
  const [marks, setMarks] = React.useState<0 | 1 | 2>(0)
  const auditionOutside = React.useRef(false)
  const [scan, setScan] = React.useState<SilenceScan | null>(null)
  const [beforeTrim, setBeforeTrim] = React.useState<[number, number] | null>(null)
  const rangeStatusId = React.useId()
  const [name, setName] = React.useState<string>(() => t('assetLibrary.trim.defaultName', {
    name: asset.source === 'project' ? nodeTitleFromFileName(asset.name, 'audio') : asset.name,
  }))
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('')
  const [playing, setPlaying] = React.useState(false), [cancelled, setCancelled] = React.useState(false)
  const cancelRequested = React.useRef(false)
  const start = seconds(range[0]), end = seconds(range[1])
  const valid = duration > 0 && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= duration && end - start >= minimumSelection
  // Detection never moves the handles on its own or expands a hand-picked selection.
  const trimStart = scan?.status === 'available' ? Math.max(start, scan.start) : start
  const trimEnd = scan?.status === 'available' ? Math.min(end, scan.end) : end
  const removable = trimStart - start + (end - trimEnd)
  const canTrim = valid && trimEnd - trimStart >= minimumSelection && removable >= .001
  const silenceDisabled = busy || (!canTrim && !beforeTrim)
  const rangeStatus = () => {
    if (!duration) return error ? '' : label('loading')
    if (!valid) return label('invalidRange')
    if (marks === 1) return label('markEnd')
    if (beforeTrim) return t('assetLibrary.trim.silenceRemoved', { seconds: (start - beforeTrim[0] + (beforeTrim[1] - end)).toFixed(3) })
    if (!scan) return label('checkingSilence')
    if (scan.status === 'unavailable') return label('silenceUnavailable')
    if (scan.status === 'silent') return label('allSilent')
    if (trimEnd - trimStart < minimumSelection) return label('selectionTooShort')
    if (!canTrim) return label('noEdgeSilence')
    return t('assetLibrary.trim.silenceFound', { seconds: removable.toFixed(3) })
  }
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
    const stopAtEnd = () => {
      if (audio.paused || auditionOutside.current || audio.currentTime < end) return
      audio.pause()
      audio.currentTime = end
    }
    const tick = () => {
      stopAtEnd()
      if (!audio.paused) frame = requestAnimationFrame(tick)
    }
    const play = () => {
      if (busy || (!valid && !auditionOutside.current)) { audio.pause(); return }
      if (!auditionOutside.current && (audio.currentTime < start || audio.currentTime >= end)) audio.currentTime = start
      setPlaying(true)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    }
    const pause = () => { setPlaying(false); cancelAnimationFrame(frame) }
    const seek = () => { if (!auditionOutside.current && !audio.paused && (audio.currentTime < start || audio.currentTime >= end)) audio.pause() }
    audio.addEventListener('play', play); audio.addEventListener('pause', pause); audio.addEventListener('seeking', seek)
    audio.addEventListener('timeupdate', stopAtEnd)
    return () => {
      cancelAnimationFrame(frame)
      audio.removeEventListener('play', play); audio.removeEventListener('pause', pause); audio.removeEventListener('seeking', seek)
      audio.removeEventListener('timeupdate', stopAtEnd)
    }
  }, [valid, start, end, busy])
  const changeRange = (value: typeof range, restore: [number, number] | null = null) => {
    media.current?.pause()
    auditionOutside.current = false
    setMarks(0)
    setRange(value)
    setBeforeTrim(restore)
    setError('')
  }
  const mark = (time: number, other?: number) => {
    if (busy || duration < .01) return
    const next = other == null
      ? nextAudioRange(marks ? start : null, marks === 2 ? end : null, time, minimumSelection)
      : orderedAudioRange(time, other, minimumSelection)
    if (!next) return
    const [a,b] = next
    changeRange([a == null ? 0 : Math.min(a, duration - .01), b ?? duration])
    setMarks(a == null ? 0 : b == null ? 1 : 2)
  }
  const toggleSilence = () => {
    if (silenceDisabled) return
    const next: [number, number] = beforeTrim ?? [trimStart, trimEnd]
    changeRange(next, beforeTrim ? null : [start, end])
    // Space resumes at currentTime, so move the playhead even if it was inside the new range.
    if (media.current) media.current.currentTime = next[0]
  }
  const preview = async (restart = true, point?: number) => {
    const audio = media.current
    if (!audio || busy || (point == null && !valid)) return
    if (point == null && !audio.paused) { audio.pause(); return }
    // Audition the original on either side of the edit without changing the cut.
    auditionOutside.current = point != null && (!valid || point < start || point >= end)
    if (point != null) audio.currentTime = point
    else if (restart || audio.currentTime < start || audio.currentTime >= end) audio.currentTime = start
    if (!audio.paused) return
    try { await audio.play() } catch (reason) {
      if (alive.current && !(reason instanceof DOMException && reason.name === 'AbortError')) setError(label('playFailed'))
    }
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
      const saved = await api.trim({ requestId: request.current, projectId, sourceUrl: asset.renderUrl,
        name: name.trim(), startSeconds: start, endSeconds: end, audioTag: DEFAULT_TRIM_AUDIO_TAG })
      if (alive.current) {
        const origin = media.current?.closest('.audio-trim-track')?.getBoundingClientRect()
        onSaved()
        onClose()
        if (!origin || !announceSavedAudio({ projectId, action: 'trim', origin, url: saved.url, name: saved.name, tag: DEFAULT_TRIM_AUDIO_TAG })) {
          toast(label('saved'), 'success')
        }
      }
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
    title={<span className="audio-trim-heading"><IconScissors size={19} stroke={1.7} />{label('title')}
      <span className="audio-trim-file" title={asset.name}>{asset.name}</span>
      <span className="audio-trim-total">{label('originalLength')} <time>{audioTrimTime(duration)}</time></span>
    </span>} centered size={800} zIndex={10000} closeButtonProps={{ icon: <IconX size={18} /> }}
    closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} onKeyDown={event => event.stopPropagation()}
    onKeyDownCapture={event => { if (consumePlaybackSpace(event) && !event.repeat) void preview(false) }}
    onKeyUpCapture={event => { consumePlaybackSpace(event) }}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div className="audio-trim-dialog" data-audio-trim-dialog data-canvas-pointer-lock="true" data-canvas-wheel-lock="true">
      <AudioTrimTimeline duration={duration} start={start} end={end} disabled={duration < .01 || busy} onChange={changeRange}
        onMark={mark} onListen={time => void preview(false, time)} onToggle={() => void preview(false)}
        onScrub={time => {
          const audio = media.current
          if (!audio) return
          audio.pause()
          if (time != null) audio.currentTime = time
        }}>
        <div className="audio-trim-preview">
        <AudioWaveformPlayer url={asset.renderUrl} title={asset.name} showTitle={false} variant="trim" mediaRef={media} onSilenceScan={setScan} mediaProps={{ preload: 'metadata',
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
        <DesignNumberInput className="audio-trim-start" label={label('start')} value={range[0]} onChange={value => changeRange([value, range[1]])} min={0} max={duration} step={.01} decimalScale={3} fixedDecimalScale clampBehavior="none" disabled={!duration || busy} />
        <div className="audio-trim-kept"><span>{label('selection')}</span><strong>{valid ? (end - start).toFixed(3) : '—'}<small> s</small></strong></div>
        <DesignNumberInput className="audio-trim-end" label={label('end')} value={range[1]} onChange={value => changeRange([range[0], value])} min={0} max={duration} step={.01} decimalScale={3} fixedDecimalScale clampBehavior="none" disabled={!duration || busy} />
      </div>
      <div className="audio-trim-transport">
        <DesignButton variant="subtle" className="audio-trim-listen" title={label('spaceHint')} aria-keyshortcuts="Space" disabled={!valid || busy}
          leftSection={playing ? <IconPlayerPause size={16} /> : <IconPlayerPlayFilled size={16} />} onClick={() => void preview()}>{label(playing ? 'pause' : 'preview')}</DesignButton>
        <DesignButton className="audio-trim-silence" disabled={silenceDisabled} aria-describedby={rangeStatusId}
          title={label(beforeTrim ? 'restoreSelection' : 'silenceHint')} onClick={toggleSilence}
          leftSection={beforeTrim ? <IconArrowBackUp size={16} /> : <IconSparkles size={16} />}>
          {label(beforeTrim ? 'restoreSelection' : 'trimSilence')}
        </DesignButton>
        <DesignButton variant="subtle" className="audio-trim-reset" disabled={!duration || busy} leftSection={<IconRotate size={15} />} onClick={() => changeRange([0, duration])}>{label('reset')}</DesignButton>
        <span className="audio-trim-range-status" id={rangeStatusId} role="status">{rangeStatus()}</span>
      </div>
      <AudioTrimName projectId={projectId} name={name} onChange={setName} disabled={busy} />
      {error && <p role="alert" className="audio-trim-error">{error}</p>}
      <div className="audio-trim-actions">
        <span className="audio-trim-preserved" title={label('hint')}><IconLock size={14} />{label('preserved')}</span>
        <span className="audio-trim-gestures" title={label('gestureHelp')}>{label('gestures')}</span>
        <DesignButton variant="subtle" disabled={cancelled} onClick={() => void cancel()}>{label(cancelled ? 'cancelling' : 'cancel')}</DesignButton>
        <DesignButton className="audio-trim-save" variant="filled" loading={busy} disabled={!valid || !name.trim()} onClick={() => void save()}>{label(busy ? 'saving' : 'save')}</DesignButton>
      </div>
    </div>
  </DesignModal>
}
