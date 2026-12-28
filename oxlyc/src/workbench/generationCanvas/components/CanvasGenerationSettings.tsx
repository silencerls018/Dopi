import React from 'react'
import { createPortal } from 'react-dom'
import { IconAdjustmentsHorizontal, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycSelect } from '../../../design'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useModelFavorites } from '../../common/modelFavorites'
import { useDedupedModelSelect } from '../../common/useDedupedModelSelect'
import { findModelOptionByIdentifier, useGenerationModelOptions } from '../adapters/modelOptionsAdapter'
import type { CanvasGenerationDefaults, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { buildNodeModelChange, buildNodeModelChangePatch, videoVariantChange } from '../nodes/buildNodeModelChangePatch'
import { videoAdjustmentMessage } from '../nodes/videoAdjustmentMessage'
import { showInfoToast } from '../../../utils/showInfoToast'
import { chooseDefaultModelOption, resolveArchetypeForOption, resolveRenderedControls } from '../nodes/nodeModelArchetype'
import {
  applyArchetypeModeSwitch, applyArchetypeVariantSwitch, archetypeModeChoices, archetypeVariantChoices,
  currentArchetypeMode, currentArchetypeVariant, ensureArchetypeNodeMeta,
} from '../nodes/controls/archetypeMeta'
import {
  catalogControlInitialValue, controlInitialValue, controlValueToString, isParameterControl, optionLabel, optionValue,
} from '../nodes/controls/parameterControlModel'
import { GENERATION_VARIANT_COUNTS, parseGenerationVariantCount } from '../nodes/generationVariantCount'
import { enforceVideoDurationControl } from '../nodes/controls/videoDurationPolicy'
import { markdownDurationSetting, videoDurationControl } from '../nodes/markdownVideoSettings'
import { applyCanvasVideoSettings, extractGenerationSettings, generationControlPatch, generationQuantityPolicy, hasOmniLikeMode } from './generationSettingsModel'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'

type Kind = 'image' | 'video'
const EMPTY_META: Record<string, unknown> = {}

function SettingsFields({ kind, meta, onChange }: { kind: Kind; meta: Record<string, unknown>; onChange: (meta: Record<string, unknown>) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const parameterListId = React.useId()
  const options = useGenerationModelOptions(kind)
  const favorites = useModelFavorites()
  const modelKey = String(meta.modelKey || '')
  const selected = findModelOptionByIdentifier(options, modelKey, String(meta.modelVendor || ''))
  const scratch: GenerationCanvasNode = { id: 'canvas-defaults', kind, title: '', position: { x: 0, y: 0 }, meta }
  const changeModel = (value: string, vendor?: string) => {
    const option = findModelOptionByIdentifier(options, value, vendor)
    if (!option) return
    const { meta: patch, adjustments } = buildNodeModelChange({ node: scratch, nodes: [], edges: [], modelOptions: options, value, vendor })
    if (adjustments.length) showInfoToast(videoAdjustmentMessage([adjustments]))
    const archetype = resolveArchetypeForOption(option)
    const initialized = archetype ? ensureArchetypeNodeMeta(patch, archetype) || patch : patch
    onChange(extractGenerationSettings({ ...scratch, meta: initialized }, option))
  }
  const modelSelect = useDedupedModelSelect(options, selected?.value || '', changeModel, selected?.vendor)
  React.useEffect(() => {
    if (modelKey) return
    const first = chooseDefaultModelOption(options, kind === 'image', kind === 'video', favorites)
    if (first) changeModel(first.value, first.vendor)
    // Initialization only; subsequent edits remain in the dialog draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, modelKey, kind, favorites])
  const archetype = resolveArchetypeForOption(selected)
  const mode = archetype ? currentArchetypeMode(archetype, meta) : null
  const controls = resolveRenderedControls(selected, meta, kind === 'image', kind === 'video')
    .map(control => kind === 'video' && isParameterControl(control) ? enforceVideoDurationControl(control) : control)
  const quantity = generationQuantityPolicy(controls)
  const visibleControls = controls.filter(control => !(quantity.usesVariantCount && control === quantity.control))
  const durationControl = kind === 'video' ? videoDurationControl(visibleControls) : undefined
  const canReadTitle = durationControl && markdownDurationSetting([durationControl], 10) !== null
  const autoDuration = meta.videoDurationFromTitle !== false
  const modes = archetype ? archetypeModeChoices(archetype) : []
  const variants = archetype ? archetypeVariantChoices(archetype) : []
  if (!options.length) return <p className="py-8 text-center text-caption text-oxlyc-ink-60">{t('canvasDefaults.noModels')}</p>
  return <div className="grid gap-4">
    <label className="grid gap-1.5 text-caption text-oxlyc-ink-60">{t('canvasDefaults.model')}
      <OxlycSelect ariaLabel={t('canvasDefaults.model')} value={modelSelect.modelValue} options={modelSelect.modelOptions} onChange={modelSelect.onModelPick}
        onFavoriteToggle={modelSelect.onModelFavoriteToggle} favoriteActionLabel={option => t(option.favorite ? 'canvasDefaults.unfavorite' : 'canvasDefaults.favorite', { model: option.label })} />
    </label>
    {modelKey && !selected ? <p className="text-caption text-oxlyc-danger">{t('canvasDefaults.unavailable')}</p> : null}
    {modelSelect.providerOptions.length ? <label className="grid gap-1.5 text-caption text-oxlyc-ink-60">{t('canvasDefaults.provider')}
      <OxlycSelect ariaLabel={t('canvasDefaults.provider')} value={modelSelect.providerValue} options={modelSelect.providerOptions} onChange={modelSelect.onProviderPick} />
    </label> : null}
    {variants.length && archetype ? <label className="grid gap-1.5 text-caption text-oxlyc-ink-60">{t('canvasDefaults.variant')}
      <OxlycSelect ariaLabel={t('canvasDefaults.variant')} value={currentArchetypeVariant(archetype, meta)?.id || ''} options={variants.map(choice => ({ value: choice.id, label: choice.label }))}
        onChange={value => {
          const next = applyArchetypeVariantSwitch(meta, archetype, value)
          const change = videoVariantChange(scratch, next, selected, '16:9')
          onChange(change.meta)
          if (change.adjustments.length) showInfoToast(videoAdjustmentMessage([change.adjustments]))
        }} />
    </label> : null}
    {modes.length > 1 && archetype ? <label className="grid gap-1.5 text-caption text-oxlyc-ink-60">{t('canvasDefaults.mode')}
      <OxlycSelect ariaLabel={t('canvasDefaults.mode')} value={mode?.id || ''} options={modes.map(choice => ({ value: choice.id, label: choice.vendorTerm }))}
        onChange={value => onChange(applyArchetypeModeSwitch(meta, archetype, value))} />
    </label> : null}
    {kind === 'video' && archetype && !hasOmniLikeMode(archetype) ? <p className="text-micro text-oxlyc-ink-60">{t('canvasDefaults.noOmni')}</p> : null}
    <div className="grid grid-cols-2 gap-4">
      {quantity.usesVariantCount ? <label className="grid content-start gap-1.5 text-caption text-oxlyc-ink-60">{t('canvasDefaults.count')}
        <OxlycSelect ariaLabel={t('canvasDefaults.count')} value={String(parseGenerationVariantCount(String(meta.generationVariantCount || 1)))}
          options={GENERATION_VARIANT_COUNTS.map(count => ({ value: String(count), label: t('canvasDefaults.countOption', { count }) }))}
          onChange={value => onChange({ ...meta, generationVariantCount: parseGenerationVariantCount(value) })} />
      </label> : null}
      {visibleControls.map(control => {
        const parameter = isParameterControl(control)
        const value = parameter ? controlInitialValue(control, meta) : catalogControlInitialValue(control, meta)
        const setValue = (next: string) => onChange({ ...meta, ...generationControlPatch(control, next) })
        const canAuto = canReadTitle && control === durationControl
        return <div key={control.key} className="grid content-start gap-1.5 text-caption text-oxlyc-ink-60">
          <div className="flex items-center justify-between gap-2">
            <span>{control === quantity.control ? t('canvasDefaults.count') : control.label}</span>
            {canAuto ? <button type="button" aria-pressed={autoDuration} title={t('canvasDefaults.untimedDuration')}
              className={cn('rounded-oxlyc-sm border border-oxlyc-line px-2 py-0.5 text-caption', autoDuration ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'hover:bg-oxlyc-ink-05')}
              onClick={() => onChange({ ...meta, videoDurationFromTitle: !autoDuration })}>{t('canvasDefaults.autoDuration')}</button> : null}
          </div>
          {canAuto && autoDuration ? <p title={t('canvasDefaults.untimedDuration')} className="flex min-h-8 items-center rounded-oxlyc-sm border border-oxlyc-line px-2">
            {t('canvasDefaults.durationFromTitle')}
          </p> : parameter && control.type === 'boolean' ? <select aria-label={control.label} value={value} onChange={event => setValue(event.target.value)} className="h-8 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-oxlyc-ink">
            <option value="true">{t('canvasDefaults.on')}</option><option value="false">{t('canvasDefaults.off')}</option>
          </select> : parameter && (control.type === 'number' || control.type === 'text') ? <input aria-label={control.label} type={control.type === 'number' ? 'number' : 'text'} min={control.min} max={control.max} step={control.step || 1} value={value}
            placeholder={control.placeholder} list={control.options.length ? `${parameterListId}-${control.key}` : undefined}
            onChange={event => setValue(event.target.value)} onBlur={event => {
              if (control.type !== 'number') return
              const number = Number(event.target.value || control.defaultValue || control.min || 0)
              if (Number.isFinite(number)) setValue(String(Math.min(control.max ?? Infinity, Math.max(control.min ?? -Infinity, number))))
            }} className="h-8 min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-oxlyc-ink" />
            : <OxlycSelect ariaLabel={control.label} value={value} onChange={setValue}
              options={parameter ? control.options.map(option => ({ value: controlValueToString(option.value), label: option.label })) : control.options.map(option => ({ value: optionValue(option), label: optionLabel(option) }))} />}
          {parameter && control.type === 'text' && control.options.length ? <datalist id={`${parameterListId}-${control.key}`}>
            {control.options.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
          </datalist> : null}
        </div>
      })}
    </div>
  </div>
}

function SettingsDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [kind, setKind] = React.useState<Kind>('image')
  const [drafts, setDrafts] = React.useState<CanvasGenerationDefaults>(() => useGenerationCanvasStore.getState().generationDefaults)
  const nodes = useGenerationCanvasStore(state => state.nodes)
  const options = useGenerationModelOptions(kind)
  const meta = drafts[kind] || EMPTY_META
  const eligible = nodes.filter(node => getGenerationNodeExecutionKind(node.kind) === kind && !node.locked && node.status !== 'running' && node.status !== 'queued')
  const skipped = nodes.filter(node => getGenerationNodeExecutionKind(node.kind) === kind).length - eligible.length
  const selected = findModelOptionByIdentifier(options, String(meta.modelKey || ''), String(meta.modelVendor || ''))
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])
  const save = (apply: boolean) => {
    if (!selected) return
    const store = useGenerationCanvasStore.getState()
    const video = drafts.video
    store.setGenerationDefaults(video ? { ...drafts, video: { ...video, videoDurationFromTitle: video.videoDurationFromTitle !== false } } : drafts)
    if (apply) store.updateNodes(eligible.map(node => {
      const target = kind === 'video' ? { ...node, meta: { ...node.meta, videoDurationFromTitle: false } } : node
      const model = buildNodeModelChangePatch({ node: target, nodes, edges: store.edges, modelOptions: options, value: selected.value, vendor: selected.vendor })
      const settings = { ...model.meta, ...meta, pendingAspectRatio: meta.pendingAspectRatio, linkedImageAspectRatio: undefined,
        ...(kind === 'video' && { videoDurationFromTitle: meta.videoDurationFromTitle !== false }) }
      return { nodeId: node.id, patch: { meta: kind === 'video' ? applyCanvasVideoSettings(node, settings, selected, options) : settings } }
    }))
    onClose()
  }
  return createPortal(<div className="fixed inset-0 z-[100] grid place-items-center bg-black/35 p-5" data-canvas-wheel-lock="true"
    onPointerDown={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }} onWheelCapture={event => event.stopPropagation()}>
    <section role="dialog" aria-modal="true" aria-label={t('canvasDefaults.title')} className="flex max-h-[85vh] w-[560px] max-w-full flex-col overflow-hidden rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg">
      <header className="flex items-start gap-3 border-b border-oxlyc-line px-5 py-4">
        <div className="flex-1"><h2 className="text-body font-semibold text-oxlyc-ink">{t('canvasDefaults.title')}</h2><p className="mt-1 text-caption text-oxlyc-ink-60">{t('canvasDefaults.description')}</p></div>
        <button type="button" aria-label={t('canvasDefaults.close')} onClick={onClose} className="grid size-8 place-items-center rounded-oxlyc-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05"><IconX size={18} /></button>
      </header>
      <div className="grid grid-cols-2 gap-1 border-b border-oxlyc-line px-5 py-2" role="tablist">
        {(['image', 'video'] as const).map(item => <button key={item} type="button" role="tab" aria-selected={kind === item} onClick={() => setKind(item)}
          className={cn('rounded-oxlyc-sm px-3 py-2 text-caption', kind === item ? 'bg-oxlyc-accent-soft font-medium text-oxlyc-accent' : 'text-oxlyc-ink-60 hover:bg-oxlyc-ink-05')}>{t('canvasDefaults.' + item)}</button>)}
      </div>
      <div className="min-h-0 overflow-y-auto p-5"><SettingsFields key={kind} kind={kind} meta={meta} onChange={next => setDrafts(current => ({ ...current, [kind]: next }))} /></div>
      <footer className="grid gap-3 border-t border-oxlyc-line px-5 py-4">
        {skipped ? <p className="text-micro text-oxlyc-ink-60">{t('canvasDefaults.skipped', { count: skipped })}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={!selected || !eligible.length} onClick={() => save(true)} className="rounded-oxlyc-sm border border-oxlyc-line px-3 py-2 text-caption text-oxlyc-ink-80 hover:bg-oxlyc-ink-05 disabled:opacity-40">{t('canvasDefaults.apply', { count: eligible.length })}</button>
          <button type="button" disabled={!selected} onClick={() => save(false)} className="rounded-oxlyc-sm bg-oxlyc-accent px-4 py-2 text-caption font-medium text-oxlyc-paper disabled:opacity-40">{t('canvasDefaults.save')}</button>
        </div>
      </footer>
    </section>
  </div>, document.body)
}

export function CanvasGenerationSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const projectId = useProjectCanvasStore(state => state.projectId)
  React.useEffect(() => { setOpen(false) }, [canvasId, projectId])
  return <>
    <CanvasNavigationTooltipButton label={t('canvasDefaults.title')} onClick={() => setOpen(true)}><IconAdjustmentsHorizontal size={15} stroke={1.8} /></CanvasNavigationTooltipButton>
    {open ? <SettingsDialog onClose={() => setOpen(false)} /> : null}
  </>
}
