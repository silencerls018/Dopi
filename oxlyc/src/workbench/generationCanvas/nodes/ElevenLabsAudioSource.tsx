import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildElevenMusicPlan } from '../../../../electron/catalog/elevenLabsMusicPlan'
import { AudioWaveformPlayer } from '../../../media/AudioWaveformPlayer'

export function ElevenLabsAudioSource({ node, mode }: { node: GenerationCanvasNode; mode: string }) {
  useTranslation()
  const nodes = useGenerationCanvasStore(s => s.nodes), edges = useGenerationCanvasStore(s => s.edges)
  const references = resolveGenerationReferences(node, { nodes, edges }).referenceAudios
  const urls = [...new Set([...references, ...(Array.isArray(node.meta?.referenceAudioUrls) ? node.meta.referenceAudioUrls.filter((v): v is string => typeof v === 'string') : [])])]
  const url = urls[0] || ''
  const [loaded, setLoaded] = React.useState({ url: '', duration: 0, error: '' })
  const duration = loaded.url === url ? loaded.duration : 0
  const meta = node.meta || {}, editing = mode === 'reference_music' || mode === 'inpaint'
  const busy = node.status === 'running' || node.status === 'queued'
  const patch = (next: Record<string, unknown>) => {
    const store = useGenerationCanvasStore.getState(), latest = store.nodes.find(n => n.id === node.id)
    if (latest) store.updateNode(node.id, { meta: { ...latest.meta, ...next } })
  }
  const start = Number(meta.audio_start_seconds ?? 0), end = Number(meta.audio_end_seconds ?? Math.min(duration || 30, 30))
  const player = React.useRef<HTMLAudioElement>(null)
  let error = urls.length > 1 ? '每次只能处理一个音频，请保留一条输入连线或一个上传文件。' : loaded.url === url ? loaded.error : ''
  if (editing && duration > 0 && !error) {
    try { buildElevenMusicPlan(mode, meta, node.prompt || '音乐风格', Math.floor(duration * 1000), 'preview') }
    catch (e) { error = e instanceof Error ? e.message : '选区无效' }
  }
  if (mode === 'conversion' && duration > 300) error = '音频超过 5 分钟，请先裁剪再转换。'
  return <div className="eleven-audio-source">
    <p>{url ? uiText('inputAudio2', { value1: duration ? ` · ${duration.toFixed(2)} 秒` : '' }) : uiText('connectAnAudioNodeOrUploadAFile')}</p>
    {url && <AudioWaveformPlayer url={url} title={uiText('previewInputAudio')} paletteKey={node.id} mediaRef={player} mediaProps={{ preload: 'metadata',
      onLoadedMetadata: e => {
        const seconds = e.currentTarget.duration
        if (!Number.isFinite(seconds)) return
        setLoaded({ url, duration: seconds, error: '' })
        if (editing && meta.audioRangeSource !== url) patch({ audioRangeSource: url, audio_start_seconds: 0, audio_end_seconds: Math.floor(Math.min(seconds, 30) * 1000) / 1000 })
      },
      onError: () => setLoaded({ url, duration: 0, error: '浏览器无法试听此文件。执行时会重新检查格式与时长；可先转为 MP3 / WAV。' }),
      onTimeUpdate: e => { if (editing && e.currentTarget.dataset.preview === 'true' && e.currentTarget.currentTime >= end) { e.currentTarget.pause(); e.currentTarget.dataset.preview = ''; } } }} />}
    {editing && <>
      <div className="eleven-audio-source__range">
        <label>{uiText('startSeconds')}<input aria-label={uiText('selectionStartSeconds')} type="number" min="0" max={duration || undefined} step="0.01" value={start} disabled={busy} onChange={e => patch({ audio_start_seconds: Number(e.target.value) })} /></label>
        <label>{uiText('endSeconds')}<input aria-label={uiText('selectionEndSeconds')} type="number" min="0.05" max={duration || undefined} step="0.01" value={end} disabled={busy} onChange={e => patch({ audio_end_seconds: Number(e.target.value) })} /></label>
        <button type="button" disabled={!url || end <= start} onClick={() => { if (player.current) { player.current.currentTime = start; player.current.dataset.preview = 'true'; void player.current.play().catch(() => {}); } }}>{uiText('previewSelection')}</button>
      </div>
      <p>{mode === 'reference_music' ? uiText('referenceClipsMustBe00530Seconds') : uiText('inpaintingSelectionsMustBeAtLeast3Seconds')}</p>
      <details><summary>{uiText('lyricsSectionInstructionsOptional')}</summary><label className="eleven-audio-source__lyrics">{uiText('upTo30Lines200CharactersPerLine')}<textarea aria-label={uiText('lyricsSectionInstructions')} rows={3} disabled={busy} value={String(meta.music_lyrics || '')} placeholder={uiText('instrumentalEnterSectionNamesLyricsOrPerformanceInstructions')} onChange={e => patch({ music_lyrics: e.target.value })} /></label>
        <p>{uiText('enterCommaSeparatedStyleMoodAndInstrumentsIn')}</p></details>
      <p className="eleven-audio-source__cost">{uiText('thisOperationCostsMoneyInitialFullFileUpload')}</p>
      <details><summary>{uiText('uploadFeesAndCopyrightChecks')}</summary><p>{uiText('theEntireFileIsUploadedTheSelectionDefines')}</p></details>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>
}
