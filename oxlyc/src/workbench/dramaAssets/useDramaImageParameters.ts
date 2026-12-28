import { useState } from 'react'
import { useModelFavorites } from '../common/modelFavorites'
import { deriveGenerationModelCatalogStatus, useGenerationModelOptionsState } from '../generationCanvas/adapters/modelOptionsAdapter'
import { generationControlPatch } from '../generationCanvas/components/generationSettingsModel'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { buildNodeModelChangePatch } from '../generationCanvas/nodes/buildNodeModelChangePatch'
import { buildAutomaticComposerModelPatch, needsAutomaticComposerModel, resolveComposerModelOption } from '../generationCanvas/nodes/composerModelSelection'
import { applyArchetypeModeSwitch, applyArchetypeVariantSwitch, archetypeVariantChoices, currentArchetypeVariant, ensureArchetypeNodeMeta } from '../generationCanvas/nodes/controls/archetypeMeta'
import { type DynamicModelControl, isParameterControl, nodeSelectedModelAddress } from '../generationCanvas/nodes/controls/parameterControlModel'
import { fixedGenerationOutputCount, parseGenerationVariantCount, type GenerationVariantCount } from '../generationCanvas/nodes/generationVariantCount'
import { parameterGroup, parameterValue } from '../generationCanvas/nodes/groupedParameterModel'
import { resolveArchetypeForOption, resolveRenderedControls } from '../generationCanvas/nodes/nodeModelArchetype'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { specializeArchetypeForVariant } from '../../config/modelArchetypes'
import type { ModelParameterControl } from '../../config/modelCatalogMeta'
import { dramaCatalogAcceptsReferences, dramaImageMode } from './imageGenerationSettings'
import { applyCharacterTurnaroundDefaults } from '../generationCanvas/fixation/characterTurnaroundSettings'
import { comfyWorkflowTakesPrompt } from '../generationCanvas/runner/promptRequirement'
import { isReferenceAspectControl, referenceAspectPatch, useReferenceAspect } from './referenceAspect'
import { planAssetAspects } from './assetImageAspect'
import type { DramaAsset } from './model'

function canSetCount(control: DynamicModelControl, count: number): boolean {
  if (isParameterControl(control) && control.type === 'number') {
    const min = control.min ?? 1
    return count >= min && count <= (control.max ?? Infinity) && (count - min) % (control.step || 1) === 0
  }
  return control.options.some(option => Number(typeof option === 'string' ? option : option.value) === count)
}

type ManualAspect = { image?: string; key?: string }

/** The draft follows the open canvas defaults; editing it never creates or writes a canvas node. */
export function useDramaImageParameters(referenceCounts: number[], turnaround = false, restoredMeta?: Record<string, unknown>, baseImage?: string,
  assets: DramaAsset[] = [], restoredManual: boolean | ManualAspect = !!restoredMeta) {
  const [defaults] = useState(() => useGenerationCanvasStore.getState().generationDefaults.image ?? {})
  const [edited, setDraft] = useState(restoredMeta)
  const [manual, setManual] = useState<ManualAspect | undefined>(() =>
    typeof restoredManual === 'object' ? restoredManual : restoredManual ? { image: baseImage } : undefined)
  const draft = edited ?? defaults
  const state = useGenerationModelOptionsState('image')
  const favorites = useModelFavorites()
  const node: GenerationCanvasNode = { id: 'drama-image-settings', kind: 'image', title: '', position: { x: 0, y: 0 }, meta: draft }
  const selected = resolveComposerModelOption(node, state.options, favorites)
  const vendor = nodeSelectedModelAddress(draft).vendorKey
  const matched = vendor && selected?.vendor !== vendor ? null : selected
  const fallbackNode = { ...node, meta: {} }
  const fallback = !matched && !edited ? resolveComposerModelOption(fallbackNode, state.options, favorites) : null
  const model = matched ?? fallback
  const base = model && (fallback || needsAutomaticComposerModel(draft))
    ? buildAutomaticComposerModelPatch(fallback ? fallbackNode : node, model, state.options, [], []).meta
    : draft
  const archetype = resolveArchetypeForOption(model)
  const initialized = archetype ? ensureArchetypeNodeMeta(base, archetype) ?? base : base
  const variant = archetype ? currentArchetypeVariant(archetype, initialized) : null
  const specialized = archetype ? specializeArchetypeForVariant(archetype, variant?.id) : null
  const modes = new Map<string, Record<string, unknown>>()
  const modeIds = new Map<number, string>()
  let unsupportedReferences = false
  for (const count of new Set(referenceCounts)) {
    if (!specialized) {
      if (!dramaCatalogAcceptsReferences(model?.meta, count)) unsupportedReferences = true
      continue
    }
    const mode = dramaImageMode(specialized, count, initialized)
    if (mode) modeIds.set(count, mode.id)
    if (!mode) unsupportedReferences = true
    if (mode && !modes.has(mode.id)) modes.set(mode.id, applyArchetypeModeSwitch(initialized, specialized, mode.id))
  }
  const modeViews = modes.size ? [...modes.values()] : [initialized]
  const views = turnaround && (!edited || edited.pendingCharacterTurnaroundDefaults) && model
    ? modeViews.map(view => applyCharacterTurnaroundDefaults({ ...view, pendingCharacterTurnaroundDefaults: true }, model))
    : modeViews
  // A plan can include portraits and reference-based edits. Offer both modes' controls;
  // at execution each asset receives only the parameters supported by its own mode.
  const controls = new Map<string, DynamicModelControl>()
  const controlsForMode = new Map<Record<string, unknown>, DynamicModelControl[]>()
  for (const view of views) {
    const rendered = resolveRenderedControls(model, view, true, false)
    controlsForMode.set(view, rendered)
    for (const control of rendered) {
      if (control.key === 'negative_prompt') continue
      if (!controls.has(control.key)) controls.set(control.key, control)
    }
  }
  const renderedControls = [...controls.values()]
  const fixedCount = fixedGenerationOutputCount(model?.meta)
  const nativeCount = renderedControls.find(control => parameterGroup(control) === 'count')
  const repeat = parseGenerationVariantCount(String(views[0].generationVariantCount || 1))
  // Canvas defaults can encode "4 images" as count=1 plus four runs. Submit a single
  // native four-image job when the selected model provides that count.
  const inheritedCount = !edited && matched && !fixedCount && nativeCount && repeat > 1
    && Number(parameterValue(nativeCount, views[0])) === 1 && canSetCount(nativeCount, repeat)
    ? generationControlPatch(nativeCount, String(repeat)) : {}
  const quantity = fixedCount || nativeCount ? 1 : repeat
  const manualAspect = manual && manual.image === baseImage
  const manualKey = manualAspect ? manual.key ?? renderedControls.find(isReferenceAspectControl)?.key : undefined
  const aspect = useReferenceAspect(baseImage && !manualAspect && renderedControls.some(isReferenceAspectControl)
    ? baseImage : undefined)
  const unadjusted: Record<string, unknown> = { ...views[0], ...inheritedCount, generationVariantCount: quantity }
  // The asset editor owns the entire prompt. Canvas defaults must not add hidden instructions.
  delete unadjusted.negative_prompt
  // Keep the automatic choice out of the permanent draft. Removing the image restores the prior settings.
  const frames = planAssetAspects(turnaround || !model ? [] : assets, index => {
    const view = modes.get(modeIds.get(referenceCounts[index]) ?? '')
    return view && controlsForMode.get(view) || renderedControls
  }, unadjusted, manualKey, aspect.ratio)
  const meta = { ...unadjusted, ...(frames.first ?? referenceAspectPatch(renderedControls, aspect.ratio, unadjusted)) }
  const imageSettings: Record<string, unknown> = { generationVariantCount: quantity }
  if (meta.archetype) imageSettings.archetype = meta.archetype
  for (const control of renderedControls) {
    if (frames.byAsset && frames.keys.has(control.key)) continue
    const value = meta[control.key]
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) imageSettings[control.key] = value
  }
  // A mixed batch can expose different output-count controls for different input modes.
  const outputs = new Set(views.map(view => {
    const control = resolveRenderedControls(model, view, true, false).find(item => parameterGroup(item) === 'count')
    return fixedCount ?? (control ? Number(parameterValue(control, { ...view, ...imageSettings })) : quantity)
  }))
  const [count] = outputs
  const imagesPerAsset = outputs.size === 1 && Number.isSafeInteger(count) && count > 0 ? count : undefined
  const changeControl = (control: DynamicModelControl, value: string) => {
    if (isReferenceAspectControl(control)) setManual({ image: baseImage, key: control.key })
    setDraft({ ...unadjusted, ...generationControlPatch(control, value) })
  }
  const barProps = {
    inline: true,
    alwaysShowAdvanced: true,
    modelOptions: state.options,
    modelCatalogStatus: deriveGenerationModelCatalogStatus('image', state),
    selectedModelOption: model,
    renderedControls,
    archetype,
    meta,
    quantity,
    onQuantityChange: (value: GenerationVariantCount) => setDraft({ ...unadjusted, generationVariantCount: value }),
    onModelChange: (value: string, vendor?: string) => {
      setManual(undefined)
      const patch = buildNodeModelChangePatch({ node: { ...node, meta: unadjusted }, nodes: [], edges: [], modelOptions: state.options, value, vendor })
      setDraft({ ...patch.meta, generationVariantCount: 1, ...(turnaround && { pendingCharacterTurnaroundDefaults: true }) })
    },
    onParameterControlChange: (control: ModelParameterControl, value: string) => changeControl({ ...control, binding: 'parameter' }, value),
    onCatalogControlChange: changeControl,
    variantChoices: archetype ? archetypeVariantChoices(archetype) : [],
    activeVariantId: variant?.id,
    onVariantSelect: (id: string) => {
      if (archetype) {
        setManual(undefined)
        setDraft(applyArchetypeVariantSwitch(unadjusted, archetype, id))
      }
    },
  }
  const unsupportedTurnaround = turnaround && model && ((!!specialized && !modes.size) || comfyWorkflowTakesPrompt(model.meta) === false)
  return { model: unsupportedTurnaround || unsupportedReferences ? null : model, unsupportedTurnaround, unsupportedReferences,
    // Only the user's actual choices survive a view switch. Automatic framing is recalculated from the current base.
    draft: { edited, manual },
    imageSettings, imagesPerAsset, barProps, mixedModes: modes.size > 1, aspectPending: aspect.pending, frames, manualAspect: !!manualKey,
    resetAspect: manualKey && assets.length && !turnaround ? () => setManual(undefined) : undefined }
}
