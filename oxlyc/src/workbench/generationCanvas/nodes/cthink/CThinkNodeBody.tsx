import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { AudioWaveformPlayer } from '../../../../media/AudioWaveformPlayer'
import { createPortal } from 'react-dom'
import {
  IconAdjustmentsHorizontal,
  IconArrowLeft,
  IconCopy,
  IconFolderOpen,
  IconMusic,
  IconPhoto,
  IconPlayerStop,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconTool,
  IconUpload,
  IconVideo,
  IconWand,
  IconX,
} from '@tabler/icons-react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import type { SimpaiLaunchStatus, SimpaiPreset, SimpaiSchemaParam } from '../../../../desktop/simpaiBridgeTypes'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { positionInsertionBatch } from '../../store/positionInsertionBatch'
import { persistActiveWorkbenchProjectNow } from '../../../project/workbenchProjectSession'
import { cn } from '../../../../utils/cn'
import type { AssetRef } from '../../../assets/assetTypes'
import { AssetBrowserDialog } from '../../../assets/AssetBrowserDialog'
import { useCThinkWindow } from './useCThinkWindow'
import { CThinkLoraPanel } from './CThinkLoraPanel'
import { CThinkImagePreview } from './CThinkImagePreview'
import { CThinkResolutionControl } from './CThinkResolutionControl'
import { defaultResolutionValue, resolutionChoicesForPreset } from './cthinkResolution'
import { CThinkModelDownloads } from './CThinkModelDownloads'
import { CThinkLogo } from '../../../../ui/app-shell/CThinkLogo'
import { cthinkText } from './cthinkText'
import { publishCThinkRunning } from './cthinkPresence'
import {
  buildSimpaiModelProbe,
  buildSimpaiRunPayload,
  defaultSimpaiParams,
  isScenePreset,
  type CThinkUploadAsset,
} from './simpaiRunPayload'
import { bilingualChoice, bilingualLabel, presetGroup, SIMPAI_GROUPS, type SimpaiGroupKey } from './simpaiLabels'
import {
  initiallyVisibleSlotCount,
  mediaSlotsForPreset,
  outputPaths,
  resultKindFromPath,
  resultNodePosition,
  type CThinkMediaKind,
  type CThinkMediaSlot,
} from './cthinkStudioModel'

type AssetDto = { id?: string; name?: string; data?: { url?: string } }
const GROUP_STYLES: Record<SimpaiGroupKey, { shell: string; icon: string; dot: string }> = {
  image: { shell: 'border-oxlyc-media-accent/15 bg-oxlyc-media-accent/[.025]', icon: 'text-oxlyc-media-accent', dot: 'bg-oxlyc-media-accent' },
  video: { shell: 'border-oxlyc-media-video/15 bg-oxlyc-media-video/[.025]', icon: 'text-oxlyc-media-video', dot: 'bg-oxlyc-media-video' },
  audio: { shell: 'border-oxlyc-media-success/15 bg-oxlyc-media-success/[.025]', icon: 'text-oxlyc-media-success', dot: 'bg-oxlyc-media-success' },
  tool: { shell: 'border-oxlyc-media-warning/15 bg-oxlyc-media-warning/[.025]', icon: 'text-oxlyc-media-warning', dot: 'bg-oxlyc-media-warning' },
}

function CThinkMatrixMark() {
  return <CThinkLogo size={27} />
}

function choiceValue(value: unknown): string {
  const raw = String(value ?? '')
  const divider = raw.indexOf('|')
  return divider >= 0 ? raw.slice(0, divider) : raw
}

function resultDateLabel(timestamp: number | undefined): string {
  const date = new Date(timestamp || 0)
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return '日期未知'
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

function resultsByDate(results: GenerationNodeResult[]): Array<{ label: string; results: GenerationNodeResult[] }> {
  const groups = new Map<string, GenerationNodeResult[]>()
  ;[...results]
    .sort((left, right) => Number(right.createdAt || 0) - Number(left.createdAt || 0))
    .forEach((result) => {
      const label = resultDateLabel(result.createdAt)
      groups.set(label, [...(groups.get(label) || []), result])
    })
  return [...groups].map(([label, rows]) => ({ label, results: rows }))
}

function supportsNoMedia(preset: SimpaiPreset): boolean {
  const media = preset.media_capability || {}
  return (
    Number(media.min_images || 0) === 0 && Number(media.min_videos || 0) === 0 && Number(media.min_audios || 0) === 0
  )
}

function ParamControl({
  param,
  value,
  onChange,
  translations,
}: {
  param: SimpaiSchemaParam
  value: unknown
  onChange: (value: unknown) => void
  translations: Record<string, string>
}) {
  if (param.visible === false || param.interactive === false) return null
  const inputClass =
    'h-9 w-full min-w-0 max-w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:border-oxlyc-media-accent/70'
  if (param.type === 'choice')
    return (
      <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
        <span>{bilingualLabel(param.label || param.key, translations)}</span>
        <select
          aria-label={bilingualLabel(param.label || param.key, translations)}
          className={inputClass}
          value={String(value ?? '')}
          onChange={(event) => onChange(event.target.value)}
        >
          {(param.choices || []).map((item) => (
            <option key={String(item)} value={String(item)}>
              {bilingualChoice(item, translations)}
            </option>
          ))}
        </select>
      </label>
    )
  if (param.type === 'textarea')
    return (
      <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
        <span>{bilingualLabel(param.label || param.key, translations)}</span>
        <textarea
          className="min-h-24 w-full min-w-0 resize-y rounded-lg border border-white/10 bg-black/30 p-3 text-sm text-white outline-none focus:border-oxlyc-media-accent/70"
          value={String(value ?? '')}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    )
  if (param.type === 'checkbox')
    return (
      <label className="flex items-center gap-2 text-sm text-white/75">
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
        {bilingualLabel(param.label || param.key, translations)}
      </label>
    )
  if (param.type === 'number' && Number.isFinite(param.min) && Number.isFinite(param.max)) {
    const numericValue = Number(value ?? param.default ?? param.min ?? 0)
    const span = Number(param.max) - Number(param.min)
    const numericStep = param.step || (span <= 1 ? 0.01 : span <= 10 ? 0.1 : 1)
    return (
      <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
        <span className="flex items-center justify-between gap-3">
          <span>{bilingualLabel(param.label || param.key, translations)}</span>
          <input
            className="h-8 w-24 shrink-0 rounded-lg border border-white/10 bg-black/30 px-2 text-right text-xs text-white outline-none focus:border-oxlyc-media-accent/70"
            type="number"
            min={param.min}
            max={param.max}
            step={numericStep}
            value={numericValue}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        </span>
        <input
          className="h-2 w-full cursor-pointer accent-cyan-400"
          type="range"
          min={param.min}
          max={param.max}
          step={numericStep}
          value={numericValue}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </label>
    )
  }
  return (
    <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
      <span>{bilingualLabel(param.label || param.key, translations)}</span>
      <input
        className={inputClass}
        type={param.type === 'number' ? 'number' : 'text'}
        min={param.min}
        max={param.max}
        step={param.step}
        value={String(value ?? '')}
        onChange={(event) => onChange(param.type === 'number' ? Number(event.target.value) : event.target.value)}
      />
    </label>
  )
}

function blobToUpload(blob: Blob, name: string): Promise<CThinkUploadAsset> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error('读取素材失败'))
    reader.onload = () =>
      resolve({
        name,
        mime: blob.type || 'application/octet-stream',
        size: blob.size,
        dataUrl: String(reader.result || ''),
      })
    reader.readAsDataURL(blob)
  })
}

async function fileToUpload(file: File): Promise<CThinkUploadAsset> {
  return blobToUpload(file, file.name)
}

async function assetRefToUpload(asset: AssetRef): Promise<CThinkUploadAsset> {
  const response = await fetch(asset.renderUrl)
  if (!response.ok) throw new Error(`读取项目素材失败（${response.status}）`)
  return blobToUpload(await response.blob(), asset.name)
}

function UploadSlotCard({
  slot,
  asset,
  onLocal,
  onBrowse,
  onRemove,
}: {
  slot: CThinkMediaSlot
  asset?: CThinkUploadAsset
  onLocal: (file: File) => void
  onBrowse: () => void
  onRemove: () => void
}) {
  useTranslation()
  const accept = `${slot.kind}/*`
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-oxlyc-media-accent/15 bg-oxlyc-media-accent/[.035]">
      <div className="relative grid min-h-28 place-items-center overflow-hidden bg-black/20 p-3 text-center">
        {asset?.dataUrl && slot.kind === 'image' ? (
          <img src={asset.dataUrl} alt="" className="absolute inset-0 size-full object-cover opacity-75" />
        ) : null}
        {asset?.dataUrl && slot.kind === 'video' ? (
          <video src={asset.dataUrl} muted className="absolute inset-0 size-full object-cover opacity-75" />
        ) : null}
        <div className="relative min-w-0 max-w-full break-words rounded-lg bg-black/55 px-3 py-2 backdrop-blur-sm">
          <div className="text-sm text-white">
            {slot.label}
            {slot.required ? <span className="ml-1 text-oxlyc-media-warning">{uiText('required')}</span> : null}
          </div>
          <div className="mt-1 max-w-48 truncate text-xs text-white/45">{asset?.name || '尚未选择素材'}</div>
        </div>
        {asset ? (
          <button
            className="absolute right-2 top-2 rounded-lg bg-black/65 p-1.5 text-white/55 hover:text-oxlyc-media-danger"
            onClick={onRemove}
          >
            <IconTrash size={15} />
          </button>
        ) : null}
      </div>
      <div className="grid grid-cols-2 border-t border-white/10">
        <label className="flex h-10 cursor-pointer items-center justify-center gap-2 border-r border-white/10 text-xs text-white/65 hover:bg-white/5 hover:text-oxlyc-media-accent">
          <IconUpload size={15} /> {uiText('uploadFile')}<input
            type="file"
            accept={accept}
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              if (file) onLocal(file)
              event.currentTarget.value = ''
            }}
          />
        </label>
        <button
          className="flex h-10 items-center justify-center gap-2 text-xs text-white/65 hover:bg-white/5 hover:text-oxlyc-media-accent"
          onClick={onBrowse}
        >
          <IconFolderOpen size={15} /> {uiText('browseProjectAssets')}</button>
      </div>
    </div>
  )
}

function ResultPreview({
  result,
  featured = false,
  onPreview,
}: {
  result: GenerationNodeResult
  featured?: boolean
  onPreview: () => void
}) {
  useTranslation()
  return (
    <div
      className={cn(
        'min-h-0 min-w-0 overflow-hidden bg-black/25',
        featured ? 'size-full' : 'rounded-xl border border-white/10',
      )}
    >
      <div
        className={cn(
          'flex min-h-0 min-w-0 items-center justify-center overflow-hidden',
          featured ? 'size-full p-2' : 'aspect-video',
        )}
      >
        {result.type === 'image' ? (
          <button
            type="button"
            aria-label={uiText('doubleClickToEnlargeTheGeneratedImage')}
            disabled={!result.url}
            title={uiText('doubleClickToEnlarge')}
            className="flex size-full min-h-0 min-w-0 cursor-zoom-in items-center justify-center"
            onDoubleClick={(event) => {
              event.stopPropagation()
              onPreview()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onPreview()
              }
            }}
          >
            <img
              src={result.url}
              alt={uiText('generatedResults')}
              draggable={false}
              className="block h-auto max-h-full w-auto max-w-full object-contain"
            />
          </button>
        ) : null}
        {result.type === 'video' ? (
          <video src={result.url} controls className="block h-auto max-h-full w-auto max-w-full object-contain" />
        ) : null}
        {result.type === 'audio' && result.url ? <div className="w-[88%]"><AudioWaveformPlayer url={result.url} title={uiText('audioResults')} /></div> : null}
      </div>
    </div>
  )
}

function CThinkStudio({ node, onClose, host }: { node: GenerationCanvasNode; onClose: () => void; host: HTMLElement }) {
  useTranslation()
  const bridge = getDesktopBridge()?.simpai
  const projectId = useProjectCanvasStore((state) => state.projectId)
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const addNodeResult = useGenerationCanvasStore((state) => state.addNodeResult)
  const addNode = useGenerationCanvasStore((state) => state.addNode)
  const saved = (node.meta?.cthink || {}) as Record<string, unknown>
  const [presets, setPresets] = React.useState<SimpaiPreset[]>([])
  const [translations, setTranslations] = React.useState<Record<string, string>>({})
  const [presetName, setPresetName] = React.useState(String(saved.presetName || ''))
  const [theme, setTheme] = React.useState(String(saved.theme || ''))
  const [params, setParams] = React.useState<Record<string, unknown>>((saved.params as Record<string, unknown>) || {})
  const [modelCatalog, setModelCatalog] = React.useState<Record<string, unknown>>({})
  const [catalogVersion, setCatalogVersion] = React.useState(0)
  const [modelOverrides, setModelOverrides] = React.useState<Record<string, unknown>>(
    (saved.modelOverrides as Record<string, unknown>) || {},
  )
  const [resolutionOverrides, setResolutionOverrides] = React.useState<Record<string, unknown>>(
    (saved.resolutionOverrides as Record<string, unknown>) || {},
  )
  const [generationOverrides, setGenerationOverrides] = React.useState<Record<string, unknown>>(
    (saved.generationOverrides as Record<string, unknown>) || {},
  )
  const [uploads, setUploads] = React.useState<Record<string, CThinkUploadAsset>>({})
  const [advanced, setAdvanced] = React.useState(false)
  const [showMissing, setShowMissing] = React.useState(false)
  const [slotCounts, setSlotCounts] = React.useState<Record<CThinkMediaKind, number>>({ image: 0, video: 0, audio: 0 })
  const [pickingSlot, setPickingSlot] = React.useState<CThinkMediaSlot | null>(null)
  const [results, setResults] = React.useState<GenerationNodeResult[]>(
    () => [node.result, ...(node.history || [])].filter(Boolean) as GenerationNodeResult[],
  )
  const [activeResultId, setActiveResultId] = React.useState(String(node.result?.id || ''))
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [previewImage, setPreviewImage] = React.useState<string | null>(null)
  const closeImagePreview = React.useCallback(() => setPreviewImage(null), [])
  const [historyTileWidth, setHistoryTileWidth] = React.useState(220)
  const [connectedAddress, setConnectedAddress] = React.useState('127.0.0.1:8191')
  const [openGroups, setOpenGroups] = React.useState<Record<SimpaiGroupKey, boolean>>({
    image: true,
    video: false,
    audio: false,
    tool: false,
  })
  const [status, setStatus] = React.useState<'connecting' | 'ready' | 'running' | 'error'>('connecting')
  const [message, setRawMessage] = React.useState('正在连接本地 C-Think AI…')
  const setMessage = React.useCallback((value: string) => setRawMessage(cthinkText(value)), [])
  const [percent, setPercent] = React.useState(0)
  const [runId, setRunId] = React.useState('')
  const active = React.useRef(true)
  const activeRun = React.useRef('')
  React.useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      if (activeRun.current) void bridge?.control({ run_id: activeRun.current, action: 'stop' }).catch(() => undefined)
    }
  }, [bridge])
  const selected = presets.find((item) => item.name === presetName) || null
  const activeResult = results.find((result) => result.id === activeResultId) || results[0] || null

  const load = React.useCallback(async () => {
    if (!bridge) {
      setStatus('error')
      setMessage('当前桌面版本没有 C-Think AI 接口，请重启应用')
      return
    }
    setStatus('connecting')
    setMessage('正在发现 C-Think AI 服务…')
    const response = await bridge.presets()
    if (!response.ok) {
      setStatus('error')
      setMessage(response.error || 'C-Think AI 连接失败')
      return
    }
    const rows = response.presets.filter((item) => item.name)
    setPresets(rows)
    setTranslations(response.translations || {})
    const first =
      rows.find((item) => item.name === presetName && item.missing !== true) ||
      rows.find((item) => item.missing !== true && supportsNoMedia(item)) ||
      rows.find((item) => item.missing !== true) ||
      rows[0]
    if (first) {
      setPresetName(first.name)
      setTheme((current) => current || first.schema?.default_theme || first.schema?.themes?.[0] || '')
      setParams((current) =>
        Object.keys(current).length
          ? current
          : defaultSimpaiParams(first, first.schema?.default_theme || first.schema?.themes?.[0] || ''),
      )
      setSlotCounts({
        image: initiallyVisibleSlotCount(first, 'image'),
        video: initiallyVisibleSlotCount(first, 'video'),
        audio: initiallyVisibleSlotCount(first, 'audio'),
      })
    }
    setStatus('ready')
    try {
      const url = new URL(response.baseUrl || 'http://127.0.0.1:8191')
      setConnectedAddress(`${url.hostname}:${url.port || '8191'}`)
    } catch {
      setConnectedAddress('127.0.0.1:8191')
    }
    setMessage('准备就绪')
  }, [bridge, presetName, setMessage])

  React.useEffect(() => {
    void load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!bridge || !selected) return
    let disposed = false
    void bridge
      .modelCatalog({ presetNode: buildSimpaiModelProbe(selected, theme) })
      .then((response) => {
        if (disposed) return
        const catalog = response.catalog
        setModelCatalog(catalog && typeof catalog === 'object' ? (catalog as Record<string, unknown>) : {})
      })
      .catch(() => {
        if (!disposed) setModelCatalog({})
      })
    return () => {
      disposed = true
    }
  }, [bridge, selected, theme, catalogVersion])
  React.useEffect(() => {
    updateNode(node.id, {
      meta: {
        ...(node.meta || {}),
        cthink: { presetName, theme, params, modelOverrides, resolutionOverrides, generationOverrides },
      },
    })
  }, [generationOverrides, modelOverrides, node.id, params, presetName, resolutionOverrides, theme]) // eslint-disable-line react-hooks/exhaustive-deps

  const choosePreset = (name: string) => {
    const next = presets.find((item) => item.name === name)
    if (!next) return
    setPresetName(name)
    setTheme(next.schema?.default_theme || next.schema?.themes?.[0] || '')
    const nextTheme = next.schema?.default_theme || next.schema?.themes?.[0] || ''
    setParams(defaultSimpaiParams(next, nextTheme))
    setModelOverrides({})
    setResolutionOverrides({})
    setGenerationOverrides({})
    setUploads({})
    setSlotCounts({
      image: initiallyVisibleSlotCount(next, 'image'),
      video: initiallyVisibleSlotCount(next, 'video'),
      audio: initiallyVisibleSlotCount(next, 'audio'),
    })
  }

  const run = async () => {
    if (!bridge || !selected || !projectId) return
    const media = selected.media_capability || {}
    const uploaded = Object.values(uploads)
    const counts = {
      image: uploaded.filter((item) => item.mime.startsWith('image/')).length,
      video: uploaded.filter((item) => item.mime.startsWith('video/')).length,
      audio: uploaded.filter((item) => item.mime.startsWith('audio/')).length,
    }
    const missing = [
      ['图片', Number(media.min_images || 0), counts.image],
      ['视频', Number(media.min_videos || 0), counts.video],
      ['声音', Number(media.min_audios || 0), counts.audio],
    ].find(([, required, actual]) => Number(actual) < Number(required))
    if (missing) {
      setStatus('error')
      setMessage(`这个工具至少需要 ${missing[1]} 个${missing[0]}素材`)
      return
    }
    const id = `oxlyc-${node.id}-${Date.now()}`
    activeRun.current = id
    setRunId(id)
    setStatus('running')
    setPercent(1)
    setMessage('任务已提交…')
    updateNode(node.id, {
      status: 'running',
      error: undefined,
      progress: { phase: 'simpai', message: uiText('cThinkAiIsGenerating'), percent: 1, updatedAt: Date.now() },
    })
    const payload = buildSimpaiRunPayload({
      nodeId: node.id,
      projectId,
      runId: id,
      preset: selected,
      theme,
      params,
      modelOverrides,
      resolutionOverrides: selectedAspect
        ? { ...resolutionOverrides, aspect_ratio: selectedAspect }
        : resolutionOverrides,
      generationOverrides,
      uploads,
    })
    try {
      const presetNode = payload.preset_node as Record<string, unknown>
      const modelStatus = await bridge.modelStatus({
        project_id: String(payload.project_id),
        preset_node: presetNode,
        user_context: {},
      })
      if (!active.current) return
      if (modelStatus.ready === false) {
        const missingModels = Array.isArray(modelStatus.missing_models)
          ? (modelStatus.missing_models as Array<Record<string, unknown>>)
          : []
        const names = missingModels
          .slice(0, 3)
          .map((item) => String(item.path_file || ''))
          .filter(Boolean)
          .join('、')
        throw new Error(
          `模型不完整：缺少 ${Number(modelStatus.missing_count || missingModels.length)} 个模型${names ? `（${names}）` : ''}`,
        )
      }
      setMessage('正在按 C-Think AI 原生规则预检…')
      const dryRun = await bridge.dryRun(payload)
      if (!active.current) return
      if (dryRun.ok !== true) {
        const errors = Array.isArray(dryRun.errors) ? (dryRun.errors as Array<Record<string, unknown>>) : []
        const detail = errors
          .map((item) => String(item.error || ''))
          .filter(Boolean)
          .join('；')
        throw new Error(`C-Think AI 预检失败${detail ? `：${detail}` : ''}`)
      }
      await bridge.run(payload)
      if (!active.current) {
        await bridge.control({ run_id: id, action: 'stop' })
        return
      }
      while (true) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
        if (!active.current) return
        const record = await bridge.poll({ run_id: id })
        if (!active.current) return
        const nextPercent = Math.max(0, Math.min(100, Number(record.percent || 0)))
        const nextMessage = cthinkText(record.message || 'C-Think AI 正在生成…')
        setPercent(nextPercent)
        setMessage(nextMessage)
        updateNode(node.id, {
          progress: { phase: 'simpai', message: nextMessage, percent: nextPercent, updatedAt: Date.now() },
        })
        const state = String(record.state || '')
        if (state === 'failed' || state === 'canceled' || state === 'skipped')
          throw new Error(nextMessage || `C-Think AI ${state}`)
        if (state !== 'finished') continue
        const filePaths = outputPaths(record)
        if (!filePaths.length) throw new Error('C-Think AI 已完成，但没有返回输出文件')
        const importedResults: GenerationNodeResult[] = []
        for (let index = 0; index < filePaths.length; index += 1) {
          const filePath = filePaths[index]
          const imported = (await bridge.importOutput({ projectId, path: filePath, kind: 'generated' })) as AssetDto
          if (!active.current) return
          const url = String(imported?.data?.url || '')
          if (!url) throw new Error(`C-Think AI 第 ${index + 1} 个输出导入项目失败`)
          const type = resultKindFromPath(filePath, String(selected.engine_type || 'image'))
          importedResults.push({
            id: `simpai-${Date.now()}-${index}`,
            type,
            url,
            assetId: imported.id,
            model: cthinkText(selected.display_name || selected.name),
            taskId: id,
            taskKind: type,
            createdAt: Date.now() + index,
            provenance: {
              provider: 'simpai-local',
              modelKey: selected.name,
              prompt: String(params.prompt || params.scene_additional_prompt || ''),
              params: {
                ...params,
                resolution: { ...resolutionOverrides, aspect_ratio: selectedAspect },
                generation: generationOverrides,
              },
              timestamp: Date.now(),
            },
          })
        }
        const [primary, ...batchResults] = importedResults
        addNodeResult(node.id, { ...primary, batchResults })
        const existingIndices = useGenerationCanvasStore
          .getState()
          .nodes.filter((candidate) => candidate.meta?.cthinkParentId === node.id)
          .map((candidate) => Number(candidate.meta?.cthinkResultIndex))
          .filter(Number.isFinite)
        const existingCount = existingIndices.length ? Math.max(...existingIndices) + 1 : 0
        const positioned = positionInsertionBatch(importedResults.map((_, index) => ({
          kind: 'asset' as const, position: resultNodePosition(node, existingCount + index),
          size: { width: 300, height: 220 }, categoryId: node.categoryId,
        })), useGenerationCanvasStore.getState().nodes)
        importedResults.forEach((result, index) => {
          const created = addNode({
            kind: 'asset',
            title: `${cthinkText(selected.display_name || selected.name)} ${existingCount + index + 1}`,
            position: positioned[index].position,
            size: { width: 300, height: 220 },
            categoryId: node.categoryId,
            exactPosition: true,
            select: false,
            meta: { cthinkParentId: node.id, cthinkResultIndex: existingCount + index },
          })
          addNodeResult(created.id, result)
        })
        setResults((current) => [...importedResults, ...current])
        setActiveResultId(importedResults[0]?.id || '')
        updateNode(node.id, {
          status: 'success',
          progress: { phase: 'simpai', message: uiText('generationComplete'), percent: 100, updatedAt: Date.now() },
        })
        setStatus('ready')
        setPercent(100)
        setMessage(`生成完成：${importedResults.length} 个结果已显示并落到画布`)
        await persistActiveWorkbenchProjectNow()
        return
      }
    } catch (error) {
      if (!active.current) return
      const reason = cthinkText(error instanceof Error ? error.message : error)
      setStatus('error')
      setMessage(reason)
      updateNode(node.id, { status: 'error', error: reason, progress: undefined })
    } finally {
      activeRun.current = ''
      setRunId('')
    }
  }

  const stop = async () => {
    if (bridge && runId) await bridge.control({ run_id: runId, action: 'stop' }).catch(() => undefined)
  }
  const paramsList: SimpaiSchemaParam[] = selected
    ? [
        { key: 'negative_prompt', label: 'Negative Prompt', type: 'textarea', default: '' },
        { key: 'seed_random', label: 'Random Seed', type: 'checkbox', default: true },
        ...(params.seed_random === false
          ? [{ key: 'image_seed', label: 'Seed', type: 'number', min: 0, step: 1, default: 0 } as SimpaiSchemaParam]
          : []),
        ...(isScenePreset(selected) ? selected.schema?.params || [] : []),
      ]
    : []
  const mediaSlots = selected ? mediaSlotsForPreset(selected) : []
  const visibleMediaSlots = mediaSlots.filter((slot) => slot.index < slotCounts[slot.kind])
  const resolution = selected?.resolution_config || {}
  const resolutionChoices = resolutionChoicesForPreset(selected)
  const defaultAspect = String(resolution.default_aspect_ratio || resolutionChoices[0] || '')
  const selectedAspect = String(
    resolutionOverrides.aspect_ratio || defaultResolutionValue(selected, resolutionChoices) || defaultAspect,
  )
  const imageNumber = Number(generationOverrides.image_number ?? selected?.generation_config?.image_number ?? 1) || 1
  const modelSelects = [
    ['base_model', '基础模型 / Base Model', 'model_filenames'],
    ['refiner_model', '精修模型 / Refiner', 'refiner_filenames'],
    ['clip_model', '文本编码器 / CLIP', 'clip_filenames'],
    ['vae', '变分编码器 / VAE', 'vae_filenames'],
    ['upscale_model', '放大模型 / Upscale Model', 'upscale_model_filenames'],
  ] as const
  const visiblePresets = showMissing ? presets : presets.filter((preset) => preset.missing !== true)
  const groupedPresets = Object.fromEntries(
    SIMPAI_GROUPS.map((group) => [group.key, visiblePresets.filter((preset) => presetGroup(preset) === group.key)]),
  ) as Record<SimpaiGroupKey, SimpaiPreset[]>
  const defaultLoras = Array.isArray(selected?.models_config?.loras)
    ? (selected.models_config.loras as Array<Record<string, unknown>>)
    : []
  const overrideLoras = Array.isArray(modelOverrides.loras)
    ? (modelOverrides.loras as Array<Record<string, unknown>>)
    : []
  const effectiveLoras = Array.from(
    { length: Math.max(10, defaultLoras.length, overrideLoras.length) },
    (_, index) => overrideLoras[index] || defaultLoras[index] || { enabled: true, model: 'None', weight: 1 },
  )
  const updateLora = (index: number, patch: Record<string, unknown>) =>
    setModelOverrides((current) => {
      const currentOverrides = Array.isArray(current.loras) ? (current.loras as Array<Record<string, unknown>>) : []
      const loras = Array.from({ length: effectiveLoras.length }, (_, itemIndex) => ({
        ...(currentOverrides[itemIndex] || defaultLoras[itemIndex] || { enabled: true, model: 'None', weight: 1 }),
      }))
      loras[index] = { ...loras[index], ...patch }
      return { ...current, loras }
    })
  return createPortal(
    <div
      className="fixed inset-0 z-[300] bg-oxlyc-media-ground text-oxlyc-media-ink [background-image:radial-gradient(circle_at_1px_1px,rgba(92,255,205,.055)_1px,transparent_0)] [background-size:24px_24px]"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <style>{`
        @keyframes cthink-selected-matrix-flow {
          0% { transform: translate3d(-18px, 12px, 0); opacity: .38; }
          45% { opacity: .68; }
          100% { transform: translate3d(19px, -11px, 0); opacity: .42; }
        }
        .cthink-model-selected::after {
          content: '';
          position: absolute;
          inset: -24px;
          pointer-events: none;
          background-image:
            radial-gradient(circle, rgba(134, 255, 215, .72) 1.15px, transparent 1.7px),
            linear-gradient(105deg, transparent 22%, rgba(184, 255, 232, .16) 48%, transparent 72%);
          background-size: 13px 13px, 100% 100%;
          mask-image: linear-gradient(90deg, #000, rgba(0,0,0,.58) 72%, transparent);
          will-change: transform, opacity;
          animation: cthink-selected-matrix-flow 4.8s linear infinite alternate;
        }
        .cthink-model-selected {
          background: linear-gradient(105deg, rgba(87,225,181,.13), rgba(255,255,255,.035) 44%, rgba(255,255,255,.012));
        }
        .cthink-model-selected::before {
          content: '';
          position: absolute;
          inset: 0;
          pointer-events: none;
          background: linear-gradient(115deg, rgba(255,255,255,.13), transparent 28%, transparent 68%, rgba(118,255,215,.055));
          box-shadow: inset 0 1px 0 rgba(255,255,255,.13), inset 0 -1px 0 rgba(255,255,255,.025);
        }
        .cthink-model-frosted {
          background: linear-gradient(110deg, rgba(255,255,255,.025), rgba(255,255,255,.012));
          box-shadow: inset 0 1px 0 rgba(255,255,255,.025);
        }
        .cthink-result-frosted {
          box-shadow: inset 0 1px 0 rgba(255,255,255,.055), inset 0 0 70px rgba(255,255,255,.018), 0 18px 60px rgba(0,0,0,.22);
        }
        @keyframes cthink-progress-scan {
          0% { transform: translateX(-18px); opacity: 0; }
          18% { opacity: .95; }
          82% { opacity: .95; }
          100% { transform: translateX(18px); opacity: 0; }
        }
        .cthink-progress-track {
          position: relative;
          height: 14px;
          overflow: hidden;
          border-radius: 3px;
          background-color: rgba(255,255,255,.025);
          background-image: radial-gradient(circle, rgba(255,255,255,.16) 1.45px, transparent 1.9px);
          background-size: 9px 9px;
          background-position: 1px 2px;
          box-shadow: inset 0 1px 0 rgba(255,255,255,.045), inset 0 -1px 0 rgba(0,0,0,.38);
        }
        .cthink-progress-fill {
          position: relative;
          height: 100%;
          min-width: 0;
          overflow: hidden;
          background-color: rgba(78,229,181,.08);
          background-image: radial-gradient(circle, rgba(154,255,221,.96) 1.65px, transparent 2.05px);
          background-size: 9px 9px;
          background-position: 1px 2px;
          filter: drop-shadow(0 0 5px rgba(91,244,196,.4));
        }
        .cthink-progress-fill::after {
          content: '';
          position: absolute;
          top: 0;
          right: -9px;
          width: 27px;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(225,255,245,.92), transparent);
          animation: cthink-progress-scan 1.15s ease-in-out infinite;
        }
        .cthink-progress-fill[data-state='error'] {
          background-color: rgba(248,113,113,.08);
          background-image: radial-gradient(circle, rgba(248,113,113,.92) 1.65px, transparent 2.05px);
          filter: drop-shadow(0 0 5px rgba(248,113,113,.34));
        }
        .cthink-progress-fill[data-state='complete'] {
          background-color: rgba(110,231,183,.1);
        }
        .cthink-model-selected > * {
          position: relative;
          z-index: 1;
        }
        @media (prefers-reduced-motion: reduce) {
          .cthink-model-selected::after { animation: none; }
          .cthink-progress-fill::after { animation: none; }
        }
      `}</style>
      <div className="flex h-full flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-oxlyc-media-success/10 bg-oxlyc-media-ground/95 px-6 shadow-[0_1px_0_rgba(102,244,197,.035)]">
          <div className="flex items-center gap-3">
            <button className="rounded-lg p-2 hover:bg-white/10" onClick={onClose}>
              <IconArrowLeft />
            </button>
            <span className="grid size-9 place-items-center rounded-lg border border-oxlyc-media-success/15 bg-oxlyc-media-surface text-oxlyc-media-success shadow-[0_0_24px_rgba(101,244,198,.08)]">
              <CThinkMatrixMark />
            </span>
            <div>
              <div className="font-semibold tracking-wide">{uiText('cThinkAi')}</div>
              <div className="text-micro tracking-[.16em] text-white/30">{uiText('localGenerationTerminal')}</div>
            </div>
            <div className="ml-2 flex items-center gap-2 rounded-md border border-oxlyc-media-success/10 bg-oxlyc-media-success/[.025] px-3 py-1.5 font-mono text-xs text-white/55">
              <span
                className={cn(
                  'size-2 rounded-full',
                  presets.length
                    ? 'bg-oxlyc-media-success'
                    : status === 'connecting'
                      ? 'animate-pulse bg-oxlyc-media-warning'
                      : 'bg-oxlyc-media-danger',
                )}
              />
              {presets.length ? uiText('connectedTo', { value1: connectedAddress }) : message}
            </div>
            <button
              className={cn(
                'ml-3 flex items-center gap-2 rounded-md border px-3 py-2 text-xs',
                advanced
                  ? 'border-oxlyc-media-success/30 bg-oxlyc-media-success/[.07] text-oxlyc-media-success'
                  : 'border-white/10 text-white/55 hover:bg-white/5',
              )}
              onClick={() => setAdvanced((value) => !value)}
            >
              <IconAdjustmentsHorizontal size={16} /> {uiText('advancedOptions')}</button>
          </div>
          <div className="flex items-center gap-3 text-xs text-white/55">
            <button className="rounded-lg p-2 hover:bg-white/10" onClick={() => void load()}>
              <IconRefresh size={17} />
            </button>
            <button className="rounded-lg p-2 hover:bg-white/10" onClick={onClose}>
              <IconX size={19} />
            </button>
          </div>
        </header>
        <main className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)_320px] min-[1280px]:grid-cols-[286px_minmax(0,1fr)_360px]">
          <aside className="min-h-0 overflow-y-auto border-r border-oxlyc-media-success/10 bg-[linear-gradient(180deg,rgba(8,14,11,.97),rgba(5,8,7,.98))] p-3">
            <div className="mb-2 border-b border-white/[.07] px-2 pb-4 pt-1">
              <div className="text-xs font-medium tracking-[.18em] text-oxlyc-media-success/65">{uiText('modelsAndTools')}</div>
              <div className="mt-1 text-micro tracking-[.12em] text-white/25">
                {uiText('modelsTools')}{visiblePresets.length}
              </div>
              <label className="mt-3 flex items-center justify-between gap-2 text-xs text-white/60">
                {uiText('showMissingModels')}<input
                  type="checkbox"
                  checked={showMissing}
                  onChange={(event) => setShowMissing(event.target.checked)}
                />
              </label>
            </div>
            {SIMPAI_GROUPS.map((group) => {
              const rows = groupedPresets[group.key]
              if (!rows.length) return null
              const open = openGroups[group.key]
              const groupStyle = GROUP_STYLES[group.key]
              return (
                <div
                  key={group.key}
                  className={cn(
                    'mb-3 overflow-hidden rounded-lg border shadow-[0_10px_30px_rgba(0,0,0,.12)]',
                    groupStyle.shell,
                  )}
                >
                  <button
                    className={cn(
                      'flex w-full items-center justify-between px-3 py-3 text-xs font-medium transition-colors',
                      open
                        ? 'border-b border-white/[.07] bg-white/[.035] text-white/80'
                        : 'text-white/55 hover:bg-white/[.035] hover:text-white/75',
                    )}
                    onClick={() => setOpenGroups((current) => ({ ...current, [group.key]: !current[group.key] }))}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          'grid size-7 shrink-0 place-items-center rounded-lg bg-white/[.045]',
                          groupStyle.icon,
                        )}
                      >
                        {group.key === 'image' ? (
                          <IconPhoto size={15} />
                        ) : group.key === 'video' ? (
                          <IconVideo size={15} />
                        ) : group.key === 'audio' ? (
                          <IconMusic size={15} />
                        ) : (
                          <IconTool size={15} />
                        )}
                      </span>
                      <span className="truncate tracking-wide">{group.label}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 font-mono text-micro text-white/40">
                        {rows.length}
                      </span>
                      <span className={cn('size-1.5 rounded-full shadow-[0_0_9px_currentColor]', groupStyle.dot)} />
                      <span className="w-3 text-center text-sm text-white/35">{open ? '−' : '+'}</span>
                    </span>
                  </button>
                  {open ? (
                    <div className="grid gap-1 p-2">
                      {rows.map((preset) => (
                        <button
                          key={preset.name}
                          onClick={() => choosePreset(preset.name)}
                          className={cn(
                            'relative w-full overflow-hidden rounded-md border px-3 py-3 text-left transition-[background,border-color,box-shadow,transform]',
                            preset.name === presetName
                              ? 'cthink-model-selected translate-x-1 border-oxlyc-media-success/25 bg-[linear-gradient(90deg,rgba(81,235,188,.14),rgba(255,255,255,.015))] shadow-[0_10px_28px_rgba(41,155,119,.08),inset_2px_0_0_rgba(101,244,198,.85)]'
                              : 'cthink-model-frosted border-white/[.035] hover:border-white/10 hover:bg-white/[.04]',
                          )}
                        >
                          <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                              {bilingualLabel(preset.display_name || preset.name, translations)}
                            </span>
                            {preset.name === presetName ? (
                              <span className="flex items-center gap-1.5 text-micro tracking-wider text-oxlyc-media-success/80">
                                <span className="size-1.5 rounded-full bg-oxlyc-media-success shadow-[0_0_8px_rgba(110,231,183,.75)]" />{' '}
                                {uiText('current')}</span>
                            ) : null}
                            {preset.missing === true ? (
                              <span className="rounded bg-oxlyc-media-warning/15 px-1.5 py-0.5 text-micro text-oxlyc-media-warning">
                                {uiText('missingModels')}</span>
                            ) : null}
                          </div>
                          <div className="mt-1 flex gap-2 text-micro text-white/35">
                            <span>{preset.backend_engine}</span>
                            <span>{preset.engine_type}</span>
                            {supportsNoMedia(preset) ? (
                              <span className="text-oxlyc-media-success">{uiText('noMediaRequired')}</span>
                            ) : (
                              <span className="text-oxlyc-media-warning">{uiText('mediaRequired')}</span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </aside>
          <section className="flex min-h-0 min-w-0 flex-col overflow-y-auto bg-oxlyc-media-ground/70">
            <div className="relative min-h-[280px] flex-1 p-4 pb-2">
              <div className="cthink-result-frosted relative grid size-full place-items-center overflow-hidden rounded-md border border-white/10 bg-[linear-gradient(135deg,rgba(255,255,255,.045),rgba(255,255,255,.012)_42%,rgba(95,238,194,.018)),repeating-linear-gradient(0deg,transparent_0_3px,rgba(255,255,255,.012)_3px_4px),rgba(13,18,16,.62)] before:pointer-events-none before:absolute before:left-3 before:top-3 before:size-6 before:border-l before:border-t before:border-oxlyc-media-success/45 after:pointer-events-none after:absolute after:bottom-3 after:right-3 after:size-6 after:border-b after:border-r after:border-oxlyc-media-success/45">
                {activeResult ? (
                  <ResultPreview
                    result={activeResult}
                    featured
                    onPreview={() => setPreviewImage(activeResult.url || null)}
                  />
                ) : (
                  <div className="grid justify-items-center gap-3 text-oxlyc-media-success/25">
                    <CThinkMatrixMark />
                    <div className="text-xs tracking-[.2em]">{uiText('waitingForResults')}</div>
                  </div>
                )}
              </div>
              {historyOpen ? (
                <div
                  className="absolute inset-x-4 bottom-2 top-4 z-20 flex flex-col overflow-hidden rounded-md border border-oxlyc-media-success/20 bg-oxlyc-media-ground/98 shadow-2xl backdrop-blur-xl"
                  onWheel={(event) => {
                    event.stopPropagation()
                    if (!event.ctrlKey) return
                    event.preventDefault()
                    setHistoryTileWidth((current) =>
                      Math.max(120, Math.min(420, current + (event.deltaY < 0 ? 20 : -20))),
                    )
                  }}
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-3">
                    <div>
                      <div className="font-medium">{uiText('history')}</div>
                      <div className="mt-1 text-micro text-white/35">
                        {uiText('ctrlWheelToResizeThumbnailsCurrent')}{historyTileWidth}{uiText('px')}</div>
                    </div>
                    <button
                      className="rounded-lg p-2 text-white/50 hover:bg-white/10"
                      onClick={() => setHistoryOpen(false)}
                    >
                      <IconX size={18} />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-4">
                    <div className="grid min-w-0 gap-4">
                      {(['image', 'video', 'audio'] as const).map((kind) => {
                        const kindResults = results.filter((result) => result.type === kind)
                        if (!kindResults.length) return null
                        const kindLabel = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'
                        return (
                          <details key={kind} open className="rounded-xl border border-white/10 bg-white/[.025]">
                            <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
                              {kindLabel}（{kindResults.length}）
                            </summary>
                            <div className="grid gap-3 border-t border-white/10 p-3">
                              {resultsByDate(kindResults).map((group, groupIndex) => (
                                <details
                                  key={group.label}
                                  open={groupIndex === 0}
                                  className="rounded-lg border border-white/10 bg-black/20"
                                >
                                  <summary className="cursor-pointer px-3 py-2 text-xs text-white/60">
                                    {group.label}（{group.results.length}）
                                  </summary>
                                  <div
                                    className="grid items-start gap-3 border-t border-white/10 p-3"
                                    style={{
                                      gridTemplateColumns: `repeat(auto-fill, minmax(${historyTileWidth}px, 1fr))`,
                                    }}
                                  >
                                    {group.results.map((result) => (
                                      <button
                                        key={result.id}
                                        className={cn(
                                          'grid min-h-32 place-items-center overflow-hidden rounded-sm border bg-black/40 p-1 transition-[border-color,box-shadow]',
                                          result.id === activeResult?.id
                                            ? 'border-oxlyc-media-success shadow-[0_0_0_1px_rgba(110,231,183,.18)]'
                                            : 'border-white/10 hover:border-white/35',
                                        )}
                                        onClick={() => {
                                          setActiveResultId(result.id)
                                          setHistoryOpen(false)
                                        }}
                                      >
                                        {result.type === 'image' ? (
                                          <img
                                            src={result.url}
                                            alt=""
                                            className="block max-h-80 w-full object-contain"
                                          />
                                        ) : null}
                                        {result.type === 'video' ? (
                                          <video
                                            src={result.url}
                                            muted
                                            className="block max-h-80 w-full object-contain"
                                          />
                                        ) : null}
                                        {result.type === 'audio' ? (
                                          <span className="grid min-h-32 w-full place-items-center text-2xl text-oxlyc-media-accent">
                                            ♪
                                          </span>
                                        ) : null}
                                      </button>
                                    ))}
                                  </div>
                                </details>
                              ))}
                            </div>
                          </details>
                        )
                      })}
                      {!results.length ? (
                        <div className="grid min-h-40 place-items-center text-sm text-white/30">{uiText('noGenerationHistoryYet')}</div>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="px-4 py-2">
              <button
                className={cn(
                  'flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left text-xs transition-colors',
                  historyOpen
                    ? 'border-oxlyc-media-success/25 bg-oxlyc-media-success/[.055] text-oxlyc-media-success'
                    : 'border-white/10 bg-white/[.025] text-white/55 hover:border-white/20 hover:bg-white/[.045]',
                )}
                onClick={() => setHistoryOpen((value) => !value)}
              >
                <span>{uiText('history')}{results.length ? `（${results.length}）` : ''}</span>
                <span className="text-white/35">{historyOpen ? uiText('collapse') : uiText('expand')}</span>
              </button>
            </div>
            {selected ? (
              <label className="grid shrink-0 gap-1.5 border-t border-white/10 p-4 text-xs text-white/55">
                <span>{uiText('prompt')}</span>
                <textarea
                  className="h-20 resize-none rounded-md border border-oxlyc-media-success/15 bg-white/[.025] p-3 text-sm leading-5 text-white outline-none focus:border-oxlyc-media-success/55"
                  value={String(params.prompt ?? params.scene_additional_prompt ?? '')}
                  onChange={(event) =>
                    setParams((current) => ({
                      ...current,
                      [Object.prototype.hasOwnProperty.call(current, 'prompt') ? 'prompt' : 'scene_additional_prompt']:
                        event.target.value,
                    }))
                  }
                  placeholder={uiText('describeWhatYouWantToGenerate')}
                />
              </label>
            ) : null}
          </section>
          <aside className="min-h-0 min-w-0 overflow-y-auto border-l border-oxlyc-media-success/10 bg-oxlyc-media-ground/95 p-5">
            <div className="mb-4 text-sm font-medium">{uiText('parameters')}</div>
            {selected ? (
              <div className="grid gap-4">
                {visibleMediaSlots.length ? (
                  <>
                    <div className="text-xs uppercase tracking-wider text-white/35">{uiText('inputMedia')}</div>
                    {visibleMediaSlots.map((slot) => (
                      <UploadSlotCard
                        key={slot.key}
                        slot={slot}
                        asset={uploads[slot.key]}
                        onLocal={(file) =>
                          void fileToUpload(file)
                            .then((asset) => setUploads((current) => ({ ...current, [slot.key]: asset })))
                            .catch((error) => setMessage(String(error)))
                        }
                        onBrowse={() => setPickingSlot(slot)}
                        onRemove={() =>
                          setUploads((current) => {
                            const next = { ...current }
                            delete next[slot.key]
                            return next
                          })
                        }
                      />
                    ))}
                  </>
                ) : null}
                {(['image', 'video', 'audio'] as CThinkMediaKind[]).map((kind) => {
                  const available = mediaSlots.filter((slot) => slot.kind === kind)
                  if (!available.length || slotCounts[kind] >= available.length) return null
                  return (
                    <button
                      key={kind}
                      className="flex h-9 items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 text-xs text-white/45 hover:border-oxlyc-media-accent/40 hover:text-oxlyc-media-accent"
                      onClick={() =>
                        setSlotCounts((current) => ({
                          ...current,
                          [kind]: Math.min(available.length, current[kind] + 1),
                        }))
                      }
                    >
                      <IconPlus size={14} /> {uiText('add')}{kind === 'image' ? uiText('referenceImages') : kind === 'video' ? uiText('referenceVideo') : uiText('referenceAudio')} {uiText('upTo')}{' '}
                      {available.length}
                    </button>
                  )
                })}
                {mediaSlots.length ? <div className="my-1 border-t border-white/10" /> : null}
                {(selected.schema?.themes?.length || 0) > 1 ? (
                  <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
                    <span>{bilingualLabel(selected.schema?.theme_title || 'Theme', translations)}</span>
                    <select
                      className="h-10 w-full min-w-0 max-w-full rounded-md border border-white/10 bg-oxlyc-media-surface px-3 text-sm"
                      value={theme}
                      onChange={(event) => {
                        const nextTheme = event.target.value
                        setTheme(nextTheme)
                        setParams(defaultSimpaiParams(selected, nextTheme))
                      }}
                    >
                      {selected.schema?.themes?.map((item) => (
                        <option key={item} value={item}>
                          {bilingualLabel(selected.schema?.theme_labels?.[item] || item, translations)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <CThinkResolutionControl
                  choices={resolutionChoices}
                  value={selectedAspect}
                  onChange={(aspect_ratio) => setResolutionOverrides((current) => ({ ...current, aspect_ratio }))}
                />
                {selected.engine_type === 'image' ? (
                  <ParamControl
                    param={{
                      key: 'image_number',
                      label: uiText('imageCount'),
                      type: 'number',
                      min: 1,
                      max: 16,
                      step: 1,
                    }}
                    value={imageNumber}
                    translations={translations}
                    onChange={(value) => setGenerationOverrides((current) => ({ ...current, image_number: value }))}
                  />
                ) : null}
                {paramsList
                  .filter((item) => {
                    if (
                      [
                        'prompt',
                        'negative_prompt',
                        'scene_additional_prompt',
                        'scene_aspect_ratio',
                        'aspect_ratio',
                        'aspect_ratios_selection',
                        'seed_random',
                        'image_seed',
                      ].includes(item.key)
                    )
                      return false
                    return !(
                      item.type === 'checkbox' &&
                      /flash|gpu|显卡|memory|cuda|offload/i.test(`${item.key} ${item.label || ''}`)
                    )
                  })
                  .map((param) => (
                    <ParamControl
                      key={param.key}
                      param={param}
                      value={params[param.key]}
                      translations={translations}
                      onChange={(value) => setParams((current) => ({ ...current, [param.key]: value }))}
                    />
                  ))}
                {advanced ? (
                  <>
                    <div className="my-2 border-t border-white/10 pt-4 text-xs uppercase tracking-wider text-white/35">
                      {uiText('advancedOptions2')}</div>
                    <ParamControl
                      param={{ key: 'negative_prompt', label: 'Negative Prompt', type: 'textarea', default: '' }}
                      value={params.negative_prompt}
                      translations={translations}
                      onChange={(value) => setParams((current) => ({ ...current, negative_prompt: value }))}
                    />
                    <ParamControl
                      param={{ key: 'seed_random', label: 'Random Seed', type: 'checkbox', default: true }}
                      value={params.seed_random}
                      translations={translations}
                      onChange={(value) => setParams((current) => ({ ...current, seed_random: value }))}
                    />
                    {params.seed_random === false ? (
                      <ParamControl
                        param={{ key: 'image_seed', label: 'Seed', type: 'number', min: 0, max: 2147483647, step: 1 }}
                        value={params.image_seed}
                        translations={translations}
                        onChange={(value) => setParams((current) => ({ ...current, image_seed: value }))}
                      />
                    ) : null}
                    {paramsList
                      .filter(
                        (item) =>
                          item.type === 'checkbox' &&
                          /flash|gpu|显卡|memory|cuda|offload/i.test(`${item.key} ${item.label || ''}`),
                      )
                      .map((param) => (
                        <div key={param.key} className="grid gap-1">
                          <ParamControl
                            param={param}
                            value={params[param.key]}
                            translations={translations}
                            onChange={(value) => setParams((current) => ({ ...current, [param.key]: value }))}
                          />
                          <div className="text-micro leading-4 text-white/35">
                            {uiText('checkedMeansEnabledTurnOffForRtx20')}</div>
                        </div>
                      ))}
                  </>
                ) : null}
                <details className="min-w-0 rounded-lg border border-white/10 p-3">
                  <summary className="cursor-pointer text-sm text-white/75">{uiText('modelConfiguration')}</summary>
                  <div className="mt-3 grid min-w-0 gap-3">
                    {modelSelects.map(([key, label, catalogKey]) => {
                      const choices = Array.isArray(modelCatalog[catalogKey])
                        ? (modelCatalog[catalogKey] as unknown[])
                        : []
                      const defaults = selected.models_config || {}
                      return (
                        <label key={key} className="grid min-w-0 gap-1 text-xs text-white/45">
                          <span>{label}</span>
                          <select
                            className="h-9 w-full min-w-0 max-w-full rounded-lg border border-white/10 bg-oxlyc-media-surface px-2 text-xs text-white"
                            value={String(modelOverrides[key] ?? defaults[key] ?? '')}
                            onChange={(event) =>
                              setModelOverrides((current) => ({ ...current, [key]: choiceValue(event.target.value) }))
                            }
                          >
                            {choices.length ? (
                              choices.map((item) => (
                                <option key={String(item)} value={String(item)}>
                                  {cthinkText(item)}
                                </option>
                              ))
                            ) : (
                              <option value={String(defaults[key] || 'None')}>
                                {cthinkText(defaults[key] || 'None')}
                              </option>
                            )}
                          </select>
                        </label>
                      )
                    })}
                  </div>
                </details>
                <CThinkLoraPanel
                  key={`loras-${selected.name}`}
                  bridge={bridge}
                  names={Array.isArray(modelCatalog.lora_filenames) ? modelCatalog.lora_filenames.map(String) : []}
                  loras={effectiveLoras}
                  onChange={updateLora}
                />
                <CThinkModelDownloads
                  key={`downloads-${selected.name}`}
                  bridge={bridge}
                  payload={{
                    project_id: projectId || 'local',
                    preset_node: buildSimpaiModelProbe(selected, theme, modelOverrides),
                    user_context: {},
                  }}
                  onReady={() => {
                    setCatalogVersion((value) => value + 1)
                    void bridge
                      ?.presets()
                      .then((response) => {
                        if (response.ok) setPresets(response.presets)
                      })
                      .catch(() => undefined)
                  }}
                />
              </div>
            ) : null}
          </aside>
        </main>
        {previewImage ? <CThinkImagePreview url={previewImage} host={host} onClose={closeImagePreview} /> : null}
        {pickingSlot ? (
          <AssetBrowserDialog
            portalHost={host}
            projectId={projectId}
            accept={[pickingSlot.kind]}
            remainingByKind={{ [pickingSlot.kind]: 1 }}
            layer="app"
            onClose={() => setPickingSlot(null)}
            onConfirm={(assets) => {
              const asset = assets[0]
              if (!asset) return
              const slot = pickingSlot
              setPickingSlot(null)
              void assetRefToUpload(asset)
                .then((upload) => setUploads((current) => ({ ...current, [slot.key]: upload })))
                .catch((error) => {
                  setStatus('error')
                  setMessage(error instanceof Error ? error.message : String(error))
                })
            }}
          />
        ) : null}
        <footer className="flex h-20 shrink-0 items-center justify-between border-t border-oxlyc-media-success/10 bg-oxlyc-media-ground/95 px-6">
          <div className="min-w-0 flex-1 pr-6">
            <div className="mb-2 flex justify-between text-xs text-white/45">
              <span>{message}</span>
              <span>{Math.round(percent)}%</span>
            </div>
            <div
              className="cthink-progress-track"
              role="progressbar"
              aria-label={message}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
            >
              <div
                className="cthink-progress-fill transition-[width] duration-500"
                data-state={status === 'error' ? 'error' : percent >= 100 ? 'complete' : 'running'}
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
          {status === 'running' ? (
            <button
              className="flex h-11 items-center gap-2 rounded-md border border-oxlyc-media-danger/30 px-5 text-oxlyc-media-danger hover:bg-oxlyc-media-danger/10"
              onClick={() => void stop()}
            >
              <IconPlayerStop size={18} />
              {uiText('stop')}</button>
          ) : (
            <button
              disabled={!selected || status === 'connecting'}
              className="cthink-generate-matrix flex h-11 items-center gap-2 rounded-md border px-6 font-medium disabled:opacity-40"
              onClick={() => void run()}
            >
              <IconWand size={18} />
              <span>{uiText('startGeneration')}</span>
            </button>
          )}
        </footer>
      </div>
    </div>,
    host,
  )
}

export function CThinkStudioSession({
  nodeId,
  host,
  onClose,
}: {
  nodeId: string
  host: HTMLElement
  onClose: () => void
}) {
  const node = useGenerationCanvasStore((state) => state.nodes.find((item) => item.id === nodeId))
  return node ? <CThinkStudio node={node} host={host} onClose={onClose} /> : null
}

export default function CThinkNodeBody({ node }: { node: GenerationCanvasNode }) {
  useTranslation()
  const bridge = getDesktopBridge()?.simpai
  const studioWindow = useCThinkWindow(node.id)
  const [installDirInput, setInstallDirInput] = React.useState('')
  const [installLocationError, setInstallLocationError] = React.useState('')
  const [pickingInstallLocation, setPickingInstallLocation] = React.useState(false)
  const [installLocationSaved, setInstallLocationSaved] = React.useState(false)
  const [service, setRawService] = React.useState<SimpaiLaunchStatus>({
    state: 'starting',
    percent: 0,
    message: uiText('detectingCThinkAi'),
  })

  const setService = React.useCallback((value: SimpaiLaunchStatus) => {
    setRawService({
      ...value,
      message: cthinkText(value.message),
      error: value.error ? cthinkText(value.error) : undefined,
    })
    // The node's initial detection must not override a newer successful background probe.
    if (value.state === 'running') publishCThinkRunning(true)
    if (value.state === 'stopping' || value.state === 'stopped') publishCThinkRunning(false)
  }, [])

  React.useEffect(() => {
    let disposed = false
    if (!bridge) {
      setService({
        state: 'error',
        percent: 0,
        message: uiText('couldNotDetectCThinkAi'),
        error: '当前桌面版本没有 C-Think AI 启动接口，请重新构建并重启 Dopi。',
      })
      return () => {
        disposed = true
      }
    }
    void bridge
      .discover({ force: true })
      .then((response) => {
        if (disposed) return
        if (response.ok) {
          setService({ state: 'running', percent: 100, message: uiText('cThinkAiStarted'), baseUrl: response.baseUrl })
          return
        }
        void bridge
          .installLocation()
          .then((location) => {
            if (disposed) return
            if (location.installDir) setInstallDirInput(location.installDir)
            setService({
              state: 'stopped',
              percent: 0,
              message: location.ok ? uiText('cThinkAiIsNotRunning') : uiText('setTheCThinkAiFolder'),
              needsInstallDir: !location.ok,
              installDir: location.installDir,
            })
          })
          .catch((error) => {
            if (disposed) return
            setService({
              state: 'error',
              percent: 0,
              message: uiText('couldNotDetectTheCThinkAiFolder'),
              error: error instanceof Error ? error.message : String(error),
              needsInstallDir: true,
            })
          })
      })
      .catch((error) => {
        if (!disposed)
          setService({ state: 'stopped', percent: 0, message: error instanceof Error ? error.message : String(error) })
      })
    return () => {
      disposed = true
    }
  }, [bridge, setService])

  React.useEffect(() => {
    if (
      !bridge ||
      (service.state !== 'starting' && service.state !== 'stopping') ||
      service.message === '正在检测 C-Think AI…'
    )
      return
    const timer = window.setInterval(() => {
      void bridge
        .launchStatus()
        .then(setService)
        .catch((error) => {
          setService({
            state: 'error',
            percent: service.percent,
            message: uiText('cThinkAiFailedToStart'),
            error: error instanceof Error ? error.message : String(error),
          })
        })
    }, 700)
    return () => window.clearInterval(timer)
  }, [bridge, service.message, service.percent, service.state, setService])

  const startSimpai = async () => {
    if (!bridge) return
    setService({ state: 'starting', percent: 1, message: uiText('requestingCThinkAiStartup') })
    try {
      setService(await bridge.launch())
    } catch (error) {
      setService({
        state: 'error',
        percent: 0,
        message: uiText('cThinkAiFailedToStart'),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const applyInstallLocation = async () => {
    if (!bridge) return
    setInstallLocationError('')
    const result = await bridge.setInstallLocation({ installDir: installDirInput })
    if (!result.ok) {
      setInstallLocationError(result.error || '无法使用该目录')
      return
    }
    setInstallDirInput(result.installDir || installDirInput)
    setService({
      state: 'stopped',
      percent: 0,
      message: uiText('folderSavedCThinkAiCanNowBe'),
      installDir: result.installDir,
    })
  }

  const pickInstallLocation = async () => {
    if (!bridge || pickingInstallLocation) return
    setPickingInstallLocation(true)
    setInstallLocationError('')
    setInstallLocationSaved(false)
    try {
      const result = await bridge.pickInstallLocation()
      if (result.canceled) return
      if (!result.ok) {
        setInstallLocationError(result.error || '所选目录无法使用')
        return
      }
      setInstallDirInput(result.installDir || '')
      setInstallLocationSaved(true)
      setService({
        state: 'stopped',
        percent: 0,
        message: uiText('folderSavedCThinkAiCanNowBe'),
        installDir: result.installDir,
      })
    } catch (error) {
      setInstallLocationError(error instanceof Error ? error.message : String(error))
    } finally {
      setPickingInstallLocation(false)
    }
  }

  const stopSimpai = async () => {
    if (!bridge) return
    studioWindow.dispose()
    setService({ state: 'stopping', percent: 100, message: uiText('stoppingCThinkAi') })
    try {
      setService(await bridge.stop())
    } catch (error) {
      setService({
        state: 'error',
        percent: 100,
        message: uiText('couldNotStopCThinkAi'),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const serviceReady = service.state === 'running'
  const isChecking = service.state === 'starting' && service.message === '正在检测 C-Think AI…'
  const entryLabel = serviceReady
    ? '打开 C-Think AI'
    : service.state === 'starting'
      ? isChecking
        ? '检测 C-Think AI…'
        : '启动 C-Think AI…'
      : service.state === 'stopping'
        ? '正在停止…'
        : service.state === 'error'
          ? service.needsInstallDir
            ? '选择 C-Think AI 目录'
            : '重新启动 C-Think AI'
          : '启动 C-Think AI'
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-oxlyc border border-oxlyc-media-accent/20 bg-[radial-gradient(circle_at_50%_42%,rgba(48,99,158,.22),transparent_46%),linear-gradient(145deg,#0b1421,#080b12_64%)] p-5 shadow-[inset_0_1px_rgba(255,255,255,.045)]">
      <div className="pointer-events-none absolute inset-0 opacity-25 [background-image:radial-gradient(circle_at_center,rgba(160,185,220,.32)_1px,transparent_1.2px)] [background-size:22px_22px]" />
      <div className="pointer-events-none absolute left-4 top-5 h-px w-[90px] bg-gradient-to-r from-transparent via-oxlyc-media-accent/55 to-transparent" />
      <div className="pointer-events-none absolute bottom-5 right-4 h-px w-[90px] bg-gradient-to-r from-transparent via-oxlyc-media-accent/55 to-transparent" />
      <div className="relative grid w-full justify-items-center gap-3 text-center">
        <button
          type="button"
          disabled={pickingInstallLocation || service.state === 'starting' || service.state === 'stopping'}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            if (serviceReady)
              studioWindow.open((host, onClose) => (
                <CThinkStudioSession nodeId={node.id} host={host} onClose={onClose} />
              ))
            else if (service.needsInstallDir) void pickInstallLocation()
            else void startSimpai()
          }}
          className="relative flex min-h-[72px] w-[min(268px,calc(100%-36px))] items-center justify-center gap-3.5 rounded-oxlyc-lg border border-oxlyc-media-accent/50 bg-gradient-to-br from-oxlyc-media-action/90 to-oxlyc-media-action-high/80 px-5 text-title font-medium tracking-wide text-oxlyc-media-ink shadow-[0_14px_42px_rgba(22,153,221,.24),inset_0_1px_rgba(255,255,255,.28)] transition-[transform,box-shadow,filter] after:pointer-events-none after:absolute after:inset-[5px] after:rounded-oxlyc after:border after:border-white/15 hover:-translate-y-0.5 hover:brightness-110 hover:shadow-[0_18px_48px_rgba(22,153,221,.32),inset_0_1px_rgba(255,255,255,.3)] disabled:cursor-wait disabled:opacity-65"
        >
          <CThinkMatrixMark />
          <span>{entryLabel}</span>
        </button>
        <button
          type="button"
          className="nodrag rounded px-2 py-1 text-micro text-white/50 underline-offset-4 hover:text-oxlyc-media-accent hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-oxlyc-media-accent disabled:cursor-not-allowed disabled:opacity-40"
          disabled={!bridge || pickingInstallLocation || serviceReady || service.state === 'starting' || service.state === 'stopping'}
          title={serviceReady ? uiText('stopCThinkAiBeforeChangingItsInstallation') : installDirInput || '选择安装目录，保存后重启软件仍然有效'}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            void pickInstallLocation()
          }}
        >
          {pickingInstallLocation ? uiText('selectingAFolder') : uiText('changeFolder')}
        </button>
        {installLocationSaved ? <span role="status" className="text-micro text-oxlyc-media-accent/70" title={installDirInput}>{uiText('folderSaved')}</span> : null}
        {installLocationError && !service.needsInstallDir ? (
          <p role="alert" className="max-w-full break-words text-micro text-oxlyc-media-danger">{cthinkText(installLocationError)}</p>
        ) : null}
        {service.state === 'starting' ? (
          <div className="w-[min(280px,calc(100%-24px))] rounded-xl border border-oxlyc-media-accent/15 bg-black/45 p-3 text-left backdrop-blur">
            <div className="mb-2 flex items-center justify-between gap-3 text-micro text-white/60">
              <span className="min-w-0 truncate">{service.message}</span>
              <span className="shrink-0 font-mono text-oxlyc-media-accent">{Math.round(service.percent)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-oxlyc-media-video to-oxlyc-media-action-high transition-[width] duration-500"
                style={{ width: `${service.percent}%` }}
              />
            </div>
          </div>
        ) : null}
        {service.state === 'error' && service.error ? (
          <div className="w-[min(300px,calc(100%-20px))] rounded-xl border border-oxlyc-media-danger/25 bg-oxlyc-media-danger/35 p-3 text-left backdrop-blur">
            <div className="flex items-start gap-2">
              <p className="max-h-16 min-w-0 flex-1 overflow-hidden break-words text-micro leading-4 text-oxlyc-media-danger/80 [overflow-wrap:anywhere]">
                {cthinkText(service.error)}
              </p>
              <button
                type="button"
                className="shrink-0 rounded-lg border border-white/10 p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                title={uiText('copyErrorDetails')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  void navigator.clipboard.writeText(service.error || service.message)
                }}
              >
                <IconCopy size={14} />
              </button>
            </div>
          </div>
        ) : null}
        {service.needsInstallDir ? (
          <div className="w-[min(340px,calc(100%-12px))] rounded-xl border border-oxlyc-media-accent/20 bg-oxlyc-media-surface/90 p-3 text-left shadow-xl backdrop-blur">
            <div className="mb-2 text-xs font-medium text-oxlyc-media-accent">{uiText('cThinkAiInstallationFolderNotFound')}</div>
            <div className="mb-2 text-micro leading-4 text-white/45">
              {uiText('chooseOrPasteTheCompleteLocalAiService')}</div>
            <input
              value={installDirInput}
              onChange={(event) => setInstallDirInput(event.target.value)}
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') void applyInstallLocation()
              }}
              placeholder={uiText('chooseOrPasteTheLocalAiServiceInstallation')}
              className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-micro text-white outline-none placeholder:text-white/25 focus:border-oxlyc-media-accent/55"
            />
            {installLocationError ? (
              <div className="mt-2 break-words text-micro leading-4 text-oxlyc-media-danger [overflow-wrap:anywhere]">
                {cthinkText(installLocationError)}
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/15 text-micro text-white/65 hover:bg-white/10"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  void pickInstallLocation()
                }}
              >
                <IconFolderOpen size={14} /> {uiText('browseFolders')}</button>
              <button
                type="button"
                className="h-8 rounded-lg border border-oxlyc-media-accent/35 bg-oxlyc-media-accent/10 text-micro text-oxlyc-media-accent hover:bg-oxlyc-media-accent/20"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  void applyInstallLocation()
                }}
              >
                {uiText('saveFolder')}</button>
            </div>
          </div>
        ) : null}
      </div>
      {serviceReady ? (
        <button
          type="button"
          className="absolute bottom-3 right-3 z-10 rounded-lg border border-oxlyc-media-danger/35 bg-oxlyc-media-danger/10 px-3 py-1.5 text-xs font-medium text-oxlyc-media-danger shadow-lg shadow-black/25 backdrop-blur hover:bg-oxlyc-media-danger/20"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            void stopSimpai()
          }}
        >
          {uiText('stop')}</button>
      ) : null}
      {studioWindow.error ? (
        <p role="alert" className="absolute inset-x-3 bottom-14 rounded bg-black/90 p-2 text-xs text-oxlyc-media-danger">
          {studioWindow.error}
        </p>
      ) : null}
    </div>
  )
}
