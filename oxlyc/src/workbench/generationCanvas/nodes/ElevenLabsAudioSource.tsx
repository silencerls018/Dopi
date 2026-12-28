import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildElevenMusicPlan } from '../../../../electron/catalog/elevenLabsMusicPlan'
import { AudioWaveformPlayer } from '../../../media/AudioWaveformPlayer'

import { IconPlayerPause, IconPlayerPlayFilled } from '@tabler/icons-react'
import { ElevenMusicSelection } from './ElevenMusicSelection'
import type { MusicRange } from './elevenMusicRange'
import type { Tr } from './ElevenArrangementEditor'

type SourceProps = {
  node: GenerationCanvasNode
  mode: string
  onHold?: (reason: string) => void
  children?: React.ReactNode
}

// Keep the waveform's normal playback independent of the bounded audition.
// timeupdate alone can miss the end of short selections by hundreds of ms.
function useSelectionPlayback(
  player: React.RefObject<HTMLAudioElement | null>,
  url: string,
  start: number,
  end: number,
  enabled: boolean,
) {
  const [listening, setListening] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    const media = player.current
    setFailed(false)
    if (!media || !enabled) return
    const stop = () => setListening(false)
    media.addEventListener('pause', stop)
    return () => {
      media.removeEventListener('pause', stop)
      stop()
    }
  }, [player, url, start, end, enabled])
  React.useEffect(() => {
    const media = player.current
    if (!listening || !media || !enabled) return
    let active = true,
      frame = 0
    const check = () => {
      if (media.currentTime >= end || media.currentTime < start - 0.001) {
        media.pause()
        setListening(false)
      }
    }
    const tick = () => {
      check()
      if (active && !media.paused) frame = requestAnimationFrame(tick)
    }
    media.addEventListener('timeupdate', check)
    media.currentTime = start
    void media
      .play()
      .then(() => {
        if (active) tick()
      })
      .catch(() => {
        if (active) {
          setListening(false)
          setFailed(true)
        }
      })
    return () => {
      active = false
      cancelAnimationFrame(frame)
      media.removeEventListener('timeupdate', check)
      media.pause()
    }
  }, [listening, player, url, start, end, enabled])
  return {
    listening,
    failed,
    toggle: () => {
      setFailed(false)
      setListening(!listening)
    },
  }
}

export function ElevenLabsAudioSource({ node, mode, onHold, children }: SourceProps) {
  const { i18n } = useTranslation()
  const tr: Tr = (zh, en) => (i18n.language?.startsWith('en') ? en : zh)
  const nodes = useGenerationCanvasStore((s) => s.nodes),
    edges = useGenerationCanvasStore((s) => s.edges)
  const references = resolveGenerationReferences(node, { nodes, edges }).referenceAudios
  const urls = [
    ...new Set([
      ...references,
      ...(Array.isArray(node.meta?.referenceAudioUrls)
        ? node.meta.referenceAudioUrls.filter((v): v is string => typeof v === 'string')
        : []),
    ]),
  ]
  const url = urls[0] || ''
  const [loaded, setLoaded] = React.useState({ url: '', duration: 0, error: '' })
  const duration = loaded.url === url ? loaded.duration : 0
  const meta = node.meta || {},
    editing = mode === 'reference_music' || mode === 'inpaint'
  const extending = mode === 'inpaint' && (meta.edit_direction === 'before' || meta.edit_direction === 'after')
  const music = editing || mode === 'extract_music'
  const reference = mode === 'reference_music'
  const selecting = editing && !extending && !!url
  const min = reference || meta.edit_direction === 'loop' ? 0.05 : 3
  const max = reference ? 30 : duration
  const busy = node.status === 'running' || node.status === 'queued'
  const patch = (next: Record<string, unknown>) => {
    const store = useGenerationCanvasStore.getState(),
      latest = store.nodes.find((n) => n.id === node.id)
    if (latest && latest.status !== 'running' && latest.status !== 'queued' && latest.meta?.modelKey === meta.modelKey)
      store.updateNode(node.id, { meta: { ...latest.meta, ...next } })
  }
  const sourceChanged = meta.audioRangeSource != null && meta.audioRangeSource !== url
  const defaultEnd = Math.floor(Math.min(duration || 30, 30) * 1000) / 1000
  const [draft, setDraft] = React.useState<MusicRange | null>(null)
  const [start, end] = draft ?? [
    sourceChanged ? 0 : Number(meta.audio_start_seconds ?? 0),
    sourceChanged ? defaultEnd : Number(meta.audio_end_seconds ?? defaultEnd),
  ]
  const save = ([from, to]: MusicRange) =>
    patch({ audioRangeSource: url, audio_start_seconds: from, audio_end_seconds: to })
  const player = React.useRef<HTMLAudioElement>(null)
  const canListen = selecting && duration > 0 && start >= 0 && end <= duration && end > start && !busy && !draft
  const preview = useSelectionPlayback(player, url, start, end, canListen)
  const multiple = urls.length > 1
  let error = multiple
    ? tr('每次只能处理一个音频，请保留一条输入连线或一个上传文件。', 'Use one connected or uploaded track at a time.')
    : loaded.url === url
      ? loaded.error
      : ''
  if (editing && duration > 0 && !error && !draft) {
    try {
      buildElevenMusicPlan(
        mode,
        { ...meta, audio_start_seconds: start, audio_end_seconds: end },
        node.prompt || '音乐风格',
        Math.floor(duration * 1000),
        'preview',
      )
    } catch (e) {
      error = e instanceof Error ? e.message : tr('选区无效', 'Invalid selection')
    }
  }
  if (mode === 'conversion' && duration > 300)
    error = tr('音频超过 5 分钟，请先裁剪再转换。', 'Trim the audio to five minutes or less before converting.')
  const checking = editing && url && loaded.url !== url
  const hold = checking
    ? tr('正在读取音频时长', 'Checking audio duration')
    : draft
      ? tr('正在调整选区', 'Adjusting selection')
      : loaded.error && error === loaded.error && !sourceChanged
        ? ''
        : error
  React.useEffect(() => {
    onHold?.(hold)
    return () => onHold?.('')
  }, [hold, onHold])
  React.useEffect(() => setDraft(null), [url, selecting, busy, mode])
  const durationLabel = duration ? ' · ' + duration.toFixed(2) + tr(' 秒', ' s') : ''
  const rangeLength = Math.round((end - start) * 1000) / 1000
  const rangeLabel = rangeLength > 0 ? rangeLength + tr(' 秒', ' s') : '—'
  const hint = reference
    ? tr('选取 0.05–30 秒，参考这段音乐的风格创作新曲。', 'Select 0.05–30 s to guide the style of a new track.')
    : meta.edit_direction === 'loop'
      ? tr('循环选段至少 0.05 秒', 'Select at least 0.05 s to loop')
      : uiText('inpaintingSelectionsMustBeAtLeast3Seconds')
  return (
    <div className={music ? 'em-source' : 'eleven-audio-source'} data-empty={!url || undefined}>
      {music ? (
        <div className="em-source-heading">
          <div className="em-attachment">{children}</div>
          {url && (
            <span className="em-source-time">
              {tr('原曲', 'Source')}
              {durationLabel}
            </span>
          )}
          {!url && <span>{uiText('connectAnAudioNodeOrUploadAFile')}</span>}
        </div>
      ) : (
        <p>{url ? uiText('inputAudio2', { value1: durationLabel }) : uiText('connectAnAudioNodeOrUploadAFile')}</p>
      )}
      {url && (
        <AudioWaveformPlayer
          url={url}
          title={uiText('previewInputAudio')}
          paletteKey={node.id}
          mediaRef={player}
          titleEditor={
            music && (
              <span className="em-selected-label" title={selecting ? hint : undefined}>
                {selecting ? (
                  <>
                    {reference ? tr('参考片段', 'Reference') : tr('选区', 'Selection')}{' '}
                    <strong data-selection-duration>{rangeLabel}</strong>
                    {reference && <small>{tr('最长 30 秒', '30 s max')}</small>}
                  </>
                ) : (
                  tr('整曲试听', 'Full track')
                )}
              </span>
            )
          }
          trackOverlay={
            selecting &&
            duration > 0 && (
              <ElevenMusicSelection
                duration={duration}
                value={[start, end]}
                min={min}
                max={max}
                disabled={busy}
                tr={tr}
                onPreview={setDraft}
                onCommit={save}
              />
            )
          }
          mediaProps={{
            preload: 'metadata',
            onLoadedMetadata: (e) => {
              const seconds = e.currentTarget.duration
              if (!Number.isFinite(seconds)) return
              setLoaded({ url, duration: seconds, error: '' })
              if (editing && meta.audioRangeSource !== url) {
                const to = Math.floor(Math.min(seconds, 30) * 1000) / 1000
                save(
                  sourceChanged
                    ? [0, to]
                    : [Number(meta.audio_start_seconds ?? 0), Number(meta.audio_end_seconds ?? to)],
                )
              }
            },
            onError: () =>
              setLoaded({
                url,
                duration: 0,
                error: tr(
                  '无法试听，请检查音频格式或转为 MP3 / WAV。执行前将重新检查。',
                  'Cannot preview. Check the format or use MP3 / WAV. Audio will be checked again before processing.',
                ),
              }),
          }}
        />
      )}
      {selecting && (
        <div className="em-range" lang={i18n.language}>
          <label>
            {tr('起点', 'Start')}
            <input
              aria-label={uiText('selectionStartSeconds')}
              type="number"
              min="0"
              max={duration || undefined}
              step="0.001"
              value={start}
              disabled={busy}
              onChange={(e) => save([Number(e.target.value), end])}
            />
            <span>s</span>
          </label>
          <span aria-hidden>–</span>
          <label>
            {tr('终点', 'End')}
            <input
              aria-label={uiText('selectionEndSeconds')}
              type="number"
              min="0.05"
              max={duration || undefined}
              step="0.001"
              value={end}
              disabled={busy}
              onChange={(e) => save([start, Number(e.target.value)])}
            />
            <span>s</span>
          </label>
          <button type="button" disabled={!canListen} onClick={preview.toggle}>
            {preview.listening ? (
              <IconPlayerPause size={14} aria-hidden />
            ) : (
              <IconPlayerPlayFilled size={13} aria-hidden />
            )}
            {preview.listening ? tr('暂停选区', 'Pause selection') : uiText('previewSelection')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {preview.failed && !error && (
        <p role="alert">
          {tr('选区试听失败，请检查音频后重试。', 'Could not play selection. Check the audio and try again.')}
        </p>
      )}
    </div>
  )
}
