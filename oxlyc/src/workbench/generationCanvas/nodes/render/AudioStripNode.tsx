/**
 * AudioStripNode body — 声音分类节点（spec §4.4，2026-06-15 升级）。
 *
 * 三态（音频统一为横向长条）：
 * - 配音/上传音频：常显播放按钮、按需波形及可拖动进度。
 * - 转写文本（result.type='text'）：文本（clamp）+ 复制 + 生成字幕（SRT）
 * - 空：上传按钮（配音模式则由 composer 填台词生成）
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconUpload, IconFileText, IconCopy, IconBadgeCc } from '@tabler/icons-react'
import { cn } from '../../../../utils/cn'
import { WorkbenchButton } from '../../../../design'
import { toast } from '../../../../ui/toast'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { readAudioMeta } from '../../model/nodeMetaFields'
import { useNodeUsageCount } from '../../hooks/useNodeRelationships'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { persistNodeImageFile } from '../../adapters/persistNodeImage'
import { UsageDot } from './CardCommon'
import { AudioWaveformPlayer } from '../../../../media/AudioWaveformPlayer'
import { AudioPreviewDialog } from '../../../../media/AudioPreviewDialog'

type Props = {
  node: GenerationCanvasNode
}

function formatDuration(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '--:--'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

// SRT 时间戳 hh:mm:ss,mmm
function srtTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = Math.floor(safe % 60)
  const ms = Math.round((safe - Math.floor(safe)) * 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

type WhisperSegment = { start?: number; end?: number; text?: string }

// 从转写结果构建 SRT：优先 verbose_json 的 segments；无则整段一条 cue。
function buildSrt(node: GenerationCanvasNode): string {
  const result = node.result
  const raw = (result?.raw || {}) as { segments?: WhisperSegment[]; text?: string; duration?: number }
  const segments = Array.isArray(raw.segments) ? raw.segments : []
  if (segments.length > 0) {
    return segments
      .map(
        (seg, i) =>
          `${i + 1}\n${srtTime(seg.start ?? 0)} --> ${srtTime(seg.end ?? (seg.start ?? 0) + 2)}\n${(seg.text || '').trim()}\n`,
      )
      .join('\n')
  }
  const text = (result?.text || raw.text || '').trim()
  if (!text) return ''
  return `1\n${srtTime(0)} --> ${srtTime(raw.duration || 5)}\n${text}\n`
}

function AudioStripNodeImpl({ node }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const meta = readAudioMeta(node)
  const usageCount = useNodeUsageCount(node.id, node.title)
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const selected = useGenerationCanvasStore((state) => state.selectedNodeIds.includes(node.id))
  const audioKindLabel = meta.audioKind
    ? meta.audioKind === 'bgm'
      ? 'BGM'
      : t(`generationCommon.audio.${meta.audioKind}` as 'generationCommon.audio.sfx')
    : null
  const result = node.result
  const isTranscript = result?.type === 'text' && Boolean(result.text)
  const [preview, setPreview] = React.useState<string | null>(null)
  const trackRef = React.useRef<HTMLDivElement>(null)
  const audioUrl = result?.type === 'audio' ? result.url : undefined
  React.useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    // The selection frame and seek target share the same screen-space scale.
    const card = track.closest<HTMLElement>('[data-focus-body="card"]') ?? track
    const apply = (zoom: number) => card.style.setProperty('--audio-canvas-zoom', String(zoom))
    apply(useGenerationCanvasStore.getState().canvasZoom)
    return useGenerationCanvasStore.subscribe((state, previous) => {
      if (state.canvasZoom !== previous.canvasZoom) apply(state.canvasZoom)
    })
  }, [audioUrl])

  const handleUpload = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (!file) return
      const createdAt = Date.now()
      const reader = new FileReader()
      reader.onload = (loadEvent) => {
        const dataUrl = loadEvent.target?.result
        if (typeof dataUrl !== 'string') return
        updateNode(node.id, {
          result: { id: `upload-audio-${createdAt}`, type: 'audio', url: dataUrl, createdAt },
          meta: { ...(node.meta || {}), audioFilename: file.name, audioMime: file.type },
        })
      }
      reader.readAsDataURL(file)
      void persistNodeImageFile(file, node.id).then((localUrl) => {
        if (!localUrl) return
        updateNode(node.id, {
          result: { id: `upload-audio-asset-${createdAt}`, type: 'audio', url: localUrl, createdAt },
        })
      })
    },
    [node.id, node.meta, updateNode],
  )

  const handleCopyText = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      void navigator.clipboard?.writeText(result?.text || '').catch(() => {})
    },
    [result?.text],
  )

  const handleGenerateSubtitle = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      const srt = buildSrt(node)
      if (!srt) {
        toast(t('generationCommon.audio.noSubtitleContent'), 'error')
        return
      }
      void navigator.clipboard
        ?.writeText(srt)
        .then(() => toast(t('generationCommon.audio.subtitleCopied'), 'success'))
        .catch(() => {})
    },
    [node, t],
  )

  // 转写文本态：文本 + 复制 + 生成字幕（SRT）。
  if (isTranscript) {
    return (
      <div className={cn('w-full h-full rounded-oxlyc-lg bg-oxlyc-paper flex items-center gap-3 px-3')}>
        <span
          className={cn(
            'inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full bg-oxlyc-accent-soft text-oxlyc-accent',
          )}
        >
          <IconFileText size={14} stroke={1.6} aria-hidden />
        </span>
        <p
          className={cn('flex-1 min-w-0 text-body-sm text-oxlyc-ink line-clamp-2 leading-snug')}
          title={result?.text || ''}
        >
          {result?.text}
        </p>
        <div className={cn('shrink-0 flex items-center gap-1')}>
          <WorkbenchButton
            variant="default"
            size="sm"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleCopyText}
            title={t('generationCommon.audio.copyTranscript')}
          >
            <IconCopy size={14} stroke={1.6} aria-hidden />
            {t('generationCommon.audio.copy')}
          </WorkbenchButton>
          <WorkbenchButton
            variant="primary"
            size="sm"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleGenerateSubtitle}
            title={t('generationCommon.audio.generateSubtitleHint')}
          >
            <IconBadgeCc size={14} stroke={1.6} aria-hidden />
            {t('generationCommon.audio.generateSubtitle')}
          </WorkbenchButton>
        </div>
      </div>
    )
  }

  if (result?.type === 'audio' && result.url) {
    const { url } = result
    const title = node.title || audioKindLabel || '声音'
    return <>
      <AudioWaveformPlayer url={url} duration={meta.durationSec || result.durationSeconds || 0}
        canvasActive={selected} onCanvasActivate={() => useGenerationCanvasStore.getState().selectNode(node.id)}
        title={title} showTitle={false} paletteKey={node.id} canvasDrag canvasTrackRef={trackRef} onPreview={() => setPreview(url)}
        mediaProps={{ onLoadedMetadata: event => {
          const durationSec = event.currentTarget.duration
          const latest = useGenerationCanvasStore.getState().nodes.find(item => item.id === node.id)
          if (latest?.result?.url === url && Number.isFinite(durationSec) && latest.meta?.durationSec !== durationSec) {
            updateNode(node.id, { meta: { ...latest.meta, durationSec } }, { undo: false })
          }
        } }} />
      {preview === url && <AudioPreviewDialog url={url} title={title} paletteKey={node.id} onClose={() => setPreview(null)} />}
    </>
  }

  return (
    <div className="w-full h-full rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper flex items-center gap-4 px-5">
      <label className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full cursor-pointer bg-oxlyc-accent-soft text-oxlyc-accent"
        aria-label={t('generationCommon.audio.upload')} title={t('generationCommon.audio.upload')}
        onPointerDown={event => event.stopPropagation()}>
        <IconUpload size={14} stroke={1.6} aria-hidden />
        <input className="hidden" type="file" accept="audio/*" onChange={handleUpload} />
      </label>
      <div className="min-w-0 text-center text-micro text-oxlyc-ink-40">
        {audioKindLabel ? <span className="block text-oxlyc-accent">{audioKindLabel}</span> : null}
        {t('generationCommon.audio.empty')}
      </div>
      <div className="text-caption text-oxlyc-ink-60 tabular-nums">
        {formatDuration(meta.durationSec)}<UsageDot count={usageCount} />
      </div>
    </div>
  )
}

const AudioStripNode = React.memo(AudioStripNodeImpl, (prev, next) => prev.node === next.node)
AudioStripNode.displayName = 'AudioStripNode'
export default AudioStripNode
