import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { createPortal } from 'react-dom'
import {
  IconAdjustmentsHorizontal,
  IconArrowLeft,
  IconPlayerStop,
  IconPlus,
  IconRefresh,
  IconWand,
  IconX,
} from '@tabler/icons-react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import type { SimpaiPreset, SimpaiSchemaParam } from '../../../../desktop/simpaiBridgeTypes'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { cn } from '../../../../utils/cn'
import { AssetBrowserDialog } from '../../../assets/AssetBrowserDialog'
import { useCThinkTask } from './useCThinkTask'
import { CThinkImagePreview } from './CThinkImagePreview'
import { CThinkResolutionControl } from './CThinkResolutionControl'
import { defaultResolutionValue, resolutionChoicesForPreset } from './cthinkResolution'
import { CThinkModelDownloads } from './CThinkModelDownloads'
import { CThinkLogo } from '../../../../ui/app-shell/CThinkLogo'
import { cthinkText } from './cthinkText'
import {
  buildSimpaiModelProbe,
  defaultSimpaiParams,
  isScenePreset,
  type CThinkUploadAsset,
} from './simpaiRunPayload'
import { bilingualLabel } from './simpaiLabels'
import {
  initiallyVisibleSlotCount,
  mediaSlotsForPreset,
  supportsNoMedia,
  type CThinkMediaKind,
  type CThinkMediaSlot,
} from './cthinkStudioModel'
import { CThinkPresetList } from './CThinkPresetList'
import { CThinkResultGallery } from './CThinkResultGallery'
import { CThinkModelSettings } from './CThinkModelSettings'
import { ParamControl, UploadSlotCard } from './CThinkStudioInputs'
import { fileToUpload, assetRefToUpload } from './cthinkUploads'
import { studioStyles } from './cthinkStudioStyles'

function CThinkStudio({ node, onClose, host }: { node: GenerationCanvasNode; onClose: () => void; host: HTMLElement }) {
  const { t } = useTranslation()
  const bridge = getDesktopBridge()?.simpai
  const projectId = useProjectCanvasStore((state) => state.projectId)
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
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
  const [slotCounts, setSlotCounts] = React.useState<Record<CThinkMediaKind, number>>({ image: 0, video: 0, audio: 0 })
  const [pickingSlot, setPickingSlot] = React.useState<CThinkMediaSlot | null>(null)
  const [results, setResults] = React.useState<GenerationNodeResult[]>(
    () => [node.result, ...(node.history || [])].filter(Boolean) as GenerationNodeResult[],
  )
  const [activeResultId, setActiveResultId] = React.useState(String(node.result?.id || ''))
  const [previewImage, setPreviewImage] = React.useState<string | null>(null)
  const closeImagePreview = React.useCallback(() => setPreviewImage(null), [])
  const [connectedAddress, setConnectedAddress] = React.useState('127.0.0.1:8191')
  const [status, setStatus] = React.useState<'connecting' | 'ready' | 'running' | 'error'>('connecting')
  const [message, setRawMessage] = React.useState('正在连接本地 C-Think AI…')
  const setMessage = React.useCallback((value: string) => setRawMessage(cthinkText(value)), [])
  const [confirmLeave, setConfirmLeave] = React.useState(false)
  const taskRevision = React.useRef(0)
  const task = useCThinkTask({
    bridge, projectId, node, setMessage,
    setStatus: (next) => {
      taskRevision.current++
      setStatus(next)
    },
    onResults: (incoming) => {
      setResults((current) => [...incoming, ...current.filter(item => item.taskId !== incoming[0]?.taskId)])
      setActiveResultId(incoming[0]?.id || '')
    },
  })
  const { percent, busy, pending } = task
  const footerMessage = pending && !busy && confirmLeave
    ? t('generationCommon.cthinkPoll.leaveWarning')
    : pending && !busy && status !== 'error' ? t('generationCommon.cthinkPoll.paused') : message
  const selected = presets.find((item) => item.name === presetName) || null

  const load = React.useCallback(async () => {
    if (!bridge) {
      setStatus('error')
      setMessage('当前桌面版本没有 C-Think AI 接口，请重启应用')
      return
    }
    setStatus('connecting')
    setMessage('正在发现 C-Think AI 服务…')
    // A saved task can be checked even if the preset catalog is still loading.
    // Do not overwrite a more recent task message with a late catalog response.
    const revision = taskRevision.current
    const response = await bridge.presets().catch((error: unknown): Awaited<ReturnType<typeof bridge.presets>> => ({
      ok: false, presets: [], error: error instanceof Error ? error.message : String(error),
    }))
    if (!response.ok) {
      if (revision === taskRevision.current) {
        setStatus('error')
        setMessage(response.error || 'C-Think AI 连接失败')
      }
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
    try {
      const url = new URL(response.baseUrl || 'http://127.0.0.1:8191')
      setConnectedAddress(`${url.hostname}:${url.port || '8191'}`)
    } catch {
      setConnectedAddress('127.0.0.1:8191')
    }
    if (revision === taskRevision.current) {
      setStatus('ready')
      setMessage('准备就绪')
    }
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
        ...useGenerationCanvasStore.getState().nodes.find(item => item.id === node.id)?.meta,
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
    await task.run({
      preset: selected, theme, params, modelOverrides, generationOverrides, uploads,
      resolutionOverrides: selectedAspect ? { ...resolutionOverrides, aspect_ratio: selectedAspect } : resolutionOverrides,
    })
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

  return createPortal(
    <div
      className="fixed inset-0 z-[300] bg-oxlyc-media-ground text-oxlyc-media-ink [background-image:radial-gradient(circle_at_1px_1px,rgba(92,255,205,.055)_1px,transparent_0)] [background-size:24px_24px]"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <style>{studioStyles}</style>
      <div className="flex h-full flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-oxlyc-media-success/10 bg-oxlyc-media-ground/95 px-6 shadow-[0_1px_0_rgba(102,244,197,.035)]">
          <div className="flex items-center gap-3">
            <button className="rounded-lg p-2 hover:bg-white/10" onClick={onClose}>
              <IconArrowLeft />
            </button>
            <span className="grid size-9 place-items-center rounded-lg border border-oxlyc-media-success/15 bg-oxlyc-media-surface text-oxlyc-media-success shadow-[0_0_24px_rgba(101,244,198,.08)]">
              <CThinkLogo size={27} />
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
            <button className="rounded-lg p-2 hover:bg-white/10 disabled:opacity-40" disabled={busy || status === 'connecting'} onClick={() => void load()}>
              <IconRefresh size={17} />
            </button>
            <button className="rounded-lg p-2 hover:bg-white/10" onClick={onClose}>
              <IconX size={19} />
            </button>
          </div>
        </header>
        <main className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)_320px] min-[1280px]:grid-cols-[286px_minmax(0,1fr)_360px]">
          <CThinkPresetList
            presets={presets}
            presetName={presetName}
            translations={translations}
            choosePreset={choosePreset}
          />
          <section className="flex min-h-0 min-w-0 flex-col overflow-y-auto bg-oxlyc-media-ground/70">
            <CThinkResultGallery
              results={results}
              activeResultId={activeResultId}
              onSelect={setActiveResultId}
              onPreview={setPreviewImage}
            />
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
                <CThinkModelSettings
                  bridge={bridge}
                  selected={selected}
                  modelCatalog={modelCatalog}
                  modelOverrides={modelOverrides}
                  setModelOverrides={setModelOverrides}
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
              <span role="status" className="line-clamp-2" title={footerMessage}>{footerMessage}</span>
              <span>{Math.round(percent)}%</span>
            </div>
            <div
              className="cthink-progress-track"
              role="progressbar"
              aria-label={footerMessage}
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
          {busy ? (
            <button
              className="flex h-11 items-center gap-2 rounded-md border border-oxlyc-media-danger/30 px-5 text-oxlyc-media-danger hover:bg-oxlyc-media-danger/10"
              disabled={task.stopping || percent >= 100}
              onClick={task.stop}
            >
              <IconPlayerStop size={18} />
              {uiText('stop')}</button>
          ) : pending ? (
            <div className="flex shrink-0 items-center gap-3">
              <button className="h-11 rounded-md px-3 text-sm text-white/60 hover:bg-white/5 hover:text-white"
                onClick={() => setConfirmLeave(value => !value)}>
                {t(confirmLeave ? 'generationCommon.cthinkPoll.back' : 'generationCommon.cthinkPoll.leave')}
              </button>
              {confirmLeave ? (
                <button className="h-11 rounded-md border border-oxlyc-media-danger/30 px-5 text-oxlyc-media-danger hover:bg-oxlyc-media-danger/10"
                  onClick={() => { task.leave(); setConfirmLeave(false) }}>
                  {t('generationCommon.cthinkPoll.confirmLeave')}
                </button>
              ) : (
                <button data-cthink-resume disabled={!bridge}
                  className="cthink-generate-matrix flex h-11 items-center gap-2 rounded-md border px-6 font-medium disabled:opacity-40"
                  onClick={() => void task.run()}>
                  <IconRefresh size={18} />{t('generationCommon.cthinkPoll.resume')}
                </button>
              )}
            </div>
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
