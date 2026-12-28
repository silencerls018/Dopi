import type { ModelArchetype } from '../../config/modelArchetypes'
import type { ModelOption } from '../../config/models'
import { generationControlPatch } from '../generationCanvas/components/generationSettingsModel'
import { buildComfyWorkflowImageUrlSlots, buildEffectiveImageCatalogConfig, isParameterControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { currentArchetypeMode } from '../generationCanvas/nodes/controls/archetypeMeta'
import { resolveRenderedControls } from '../generationCanvas/nodes/nodeModelArchetype'

export function dramaImageMode(archetype: ModelArchetype, referenceCount: number, settings?: Record<string, unknown>) {
  const modes = archetype.modes.filter(mode => {
    if (!referenceCount) return mode.slots.every(slot => slot.min === 0)
    return mode.slots.some(slot => slot.kind === 'image_ref' && slot.min <= referenceCount && slot.max >= referenceCount)
      && mode.slots.every(slot => slot.kind === 'image_ref' || slot.min === 0)
  })
  const preferred = currentArchetypeMode(archetype, settings)
  return modes.find(mode => mode.id === preferred.id) ?? modes[0]
}

export function dramaWorkflowReferenceSlots(meta: unknown) {
  return buildComfyWorkflowImageUrlSlots(meta, { firstFrame: '首帧', lastFrame: '尾帧' })
}

/** Keep custom catalog connections usable when they have no capability declaration. */
export function dramaCatalogAcceptsReferences(meta: unknown, count: number) {
  if (!count) return true
  const slots = dramaWorkflowReferenceSlots(meta)
  if (slots) return count <= slots.length
  const config = buildEffectiveImageCatalogConfig(meta)
  return (config?.supportsReferenceImages ?? config?.supportsImageToImage) !== false
}

// Optional catalog inputs can be declared without adding a default value to the node.
export function dramaHasNegativeControl(option: ModelOption, meta: Record<string, unknown>) {
  return resolveRenderedControls(option, meta, true, false).some(control => control.key === 'negative_prompt')
}

/** A batch may contain both portraits and edits. Only copy controls supported by this asset's mode. */
export function dramaImageParameterPatch(option: ModelOption, meta: Record<string, unknown>, settings: Record<string, unknown>) {
  const patch: Record<string, unknown> = {}
  // Resolve dependent controls (e.g. LibTV resolution) with the selected ratio, keeping this asset's input mode.
  const view = { ...meta, ...settings, archetype: meta.archetype }
  for (const control of resolveRenderedControls(option, view, true, false)) {
    const value = settings[control.key]
    const parameter = isParameterControl(control)
    if (parameter && control.optional && (value === null || value === '')) {
      patch[control.key] = value
      continue
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue
    const text = String(value)
    if ((!parameter || (control.type === 'select' && !control.allowCustom)) && control.options.length &&
      !control.options.some(choice => String(typeof choice === 'string' ? choice : choice.value) === text)) continue
    Object.assign(patch, generationControlPatch(control, text))
  }
  return patch
}
