import type { ModelParameterControl } from '../../../config/modelCatalogMeta'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import type { ModelOption } from '../../../config/models'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind, type GenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { generationControlPatch } from '../components/generationSettingsModel'
import { applyArchetypeVariantSwitch, currentArchetypeVariant } from './controls/archetypeMeta'
import {
  aspectControlChoice, isAspectControl, modelAspectRatioPatch, nodeSelectedModelAddress,
  type DynamicCatalogControl,
} from './controls/parameterControlModel'
import { parameterGroup } from './groupedParameterModel'
import { resolveArchetypeForOption, resolveRenderedControls } from './nodeModelArchetype'
import { parseImagePixelSize } from '../../../../electron/shared/imagePortraitRatios'

type Meta = Record<string, unknown>
type Control = ModelParameterControl | DynamicCatalogControl
type Choice = {
  modelKey: string
  vendor: string
  variantId?: string
  aspect?: string
  resolution?: string
}

// Only identifiers and discrete user choices belong here. Never save a node's
// entire meta (references, duration, prompts, credentials or provider schema).
function parseChoice(raw: unknown): Choice | undefined {
  if (!raw || typeof raw !== 'object') return
  const { modelKey, vendor, variantId, aspect, resolution } = raw as Meta
  if (typeof modelKey !== 'string' || !modelKey || typeof vendor !== 'string') return
  return {
    modelKey, vendor,
    ...(typeof variantId === 'string' && { variantId }),
    ...(typeof aspect === 'string' && { aspect }),
    ...(typeof resolution === 'string' && { resolution }),
  }
}

const sessionChoices = new Map<string, Choice>()
const storageKey = (kind: GenerationNodeExecutionKind) => 'oxlyc:canvas:generation-choice:v1:' + kind

export function readGenerationChoice(kind: GenerationNodeExecutionKind): Choice | undefined {
  const key = storageKey(kind)
  if (sessionChoices.has(key)) return sessionChoices.get(key)
  try {
    const raw = localStorage.getItem(key)
    return raw ? parseChoice(JSON.parse(raw)) : undefined
  } catch { return undefined }
}

function resolutionControl(control: Control) {
  if (isAspectControl(control)) return false
  if ('binding' in control && control.binding === 'resolution') return true
  const key = control.key.replace(/[-_]/g, '').toLowerCase()
  if (key === 'quality') {
    // Some providers put 720p/1080p in quality. Creative quality levels are unrelated.
    return control.options.some(item => /^\d+(?:p|k)$/i.test(String(typeof item === 'string' ? item : item.value)))
  }
  return parameterGroup(control) === 'resolution' || /^(?:image|video)?size$|^(?:image)?resolution(?:type)?$/.test(key)
}

function offers(control: Control, value: string) {
  return control.options.some(item => String(typeof item === 'string' ? item : item.value) === value)
}

/** Call only from explicit picker changes, never from effects, undo or model repair. */
export function rememberNodeGenerationChoice(
  kind: GenerationNodeKind, meta: Meta, options: readonly ModelOption[], control?: Control,
): void {
  const execution = getGenerationNodeExecutionKind(kind)
  if (!execution) return
  const aspect = control && aspectControlChoice(control, meta[control.key])
  // Keep the exact pixel dimensions as well. A model can offer several sizes of the same shape.
  const pixelChoice = execution === 'image' && control && parseImagePixelSize(meta[control.key])
  const resolution = control && (pixelChoice || (!aspect && resolutionControl(control))) ? String(meta[control.key]) : undefined
  if (control && !aspect && (resolution === undefined || !offers(control, resolution))) return
  const address = nodeSelectedModelAddress(meta)
  const option = findModelOptionByIdentifier(options, address.modelKey, address.vendorKey)
  if (!option || (address.vendorKey && address.vendorKey !== option.vendor)) return
  const archetype = resolveArchetypeForOption(option)
  const previous = readGenerationChoice(execution)
  const choice: Choice = {
    modelKey: option.modelKey || option.value,
    vendor: option.vendor || '',
    variantId: archetype ? currentArchetypeVariant(archetype, meta)?.id : undefined,
    aspect: aspect ?? previous?.aspect,
    resolution: resolution ?? previous?.resolution,
  }
  const key = storageKey(execution)
  try {
    localStorage.setItem(key, JSON.stringify(choice))
    sessionChoices.delete(key)
  } catch { sessionChoices.set(key, choice) }
}

export function rememberedOption(raw: unknown, options: readonly ModelOption[]) {
  const choice = parseChoice(raw)
  if (!choice) return
  // A normalized alias on another provider can use a different account or pricing.
  return options.find(option => (option.vendor || '') === choice.vendor
    && (option.modelKey || option.value) === choice.modelKey)
}

/** Restore only values still offered in this model's actual mode and variant. */
export function applyGenerationChoice(
  kind: GenerationNodeKind, supplied: Meta, meta: Meta, option: ModelOption,
): Meta {
  const choice = parseChoice(supplied.pendingGenerationChoice)
  if (!choice || !rememberedOption(choice, [option])) return meta
  const archetype = resolveArchetypeForOption(option)
  if (archetype && choice.variantId && !supplied.archetype && archetype.variants?.some(v => v.id === choice.variantId)) {
    meta = applyArchetypeVariantSwitch(meta, archetype, choice.variantId)
  }
  const execution = getGenerationNodeExecutionKind(kind)
  if (execution !== 'image' && execution !== 'video') return meta
  const controls = resolveRenderedControls(option, meta, execution === 'image', execution === 'video')
  const explicitAspect = supplied.linkedImageAspectRatio || supplied.pendingAspectRatio || supplied.aspect_ratio_user_set
  if (choice.aspect && !explicitAspect) {
    const patch = modelAspectRatioPatch(controls, choice.aspect)
    if (Object.keys(patch).length) meta = { ...meta, ...patch, aspect_ratio_user_set: true }
  }
  const { resolution } = choice
  if (resolution !== undefined && !Object.keys(supplied).some(key =>
    supplied[key] != null && parameterGroup({ key }) === 'resolution')) {
    const size = execution === 'image' && !explicitAspect && parseImagePixelSize(resolution)
    const restoreSize = size && (!choice.aspect || choice.aspect === size.ratio)
    const control = controls.find(item => (resolutionControl(item) || (restoreSize && isAspectControl(item))) && offers(item, resolution))
    if (control && supplied[control.key] == null) meta = { ...meta, ...generationControlPatch(control, resolution) }
  }
  return meta
}
