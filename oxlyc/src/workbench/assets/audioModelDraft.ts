import { selectTaskMapping, type Mapping } from '../../../electron/catalog/types'
import type { ModelOption } from '../../config/models'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { buildNodeModelChangePatch } from '../generationCanvas/nodes/buildNodeModelChangePatch'
import {
  applyArchetypeModeSwitch, archetypeModeArraySlots, archetypeModeSlotReachByKey,
} from '../generationCanvas/nodes/controls/archetypeMeta'
import { resolveArchetypeForOption } from '../generationCanvas/nodes/nodeModelArchetype'
import type { AssetRef } from './assetTypes'

/** The connected model list and its enabled transport must both support this input. */
export function audioModelActions(options: readonly ModelOption[], mappings: Mapping[]) {
  return options.flatMap(option => {
    const archetype = resolveArchetypeForOption(option)
    const vendor = option.vendor
    if (!vendor || archetype?.kind !== 'audio') return []
    return archetype.modes.flatMap(mode => {
      const slot = archetypeModeArraySlots(mode).find(input => input.accept === 'audio')
      if (!slot || slot.max < 1 || slot.min > 1 || mode.slots.some(input => input.kind !== 'audio_ref' && input.min > 0)) return []
      const task = mode.transportTaskKind ?? archetype.transportTaskKind
      const mapping = selectTaskMapping(mappings, vendor, task, option.modelKey || option.value)
      if (!mapping?.create) return []
      // Transcription attaches the file as multipart, outside the JSON body.
      if (task !== 'transcribe' && archetypeModeSlotReachByKey(mode, mapping.create.body)[slot.metaKey] === 'none') return []
      return [{ option, archetype, mode, slot }]
    })
  })
}

export type AudioModelAction = ReturnType<typeof audioModelActions>[number]

/** Build the whole draft before inserting it, so one undo removes it and its reference together. */
export function audioModelDraft(asset: AssetRef, { option, archetype, mode, slot }: AudioModelAction) {
  const node = createGenerationNode({ id: asset.id, kind: 'audio' })
  const { meta } = buildNodeModelChangePatch({
    node, nodes: [], edges: [], modelOptions: [option], value: option.value, vendor: option.vendor,
  })
  return {
    kind: 'audio' as const, categoryId: 'audio', select: true,
    title: `${translateModelDisplayText(mode.vendorTerm)} · ${asset.name}`,
    meta: { ...applyArchetypeModeSwitch(meta, archetype, mode.id), [slot.metaKey]: [asset.renderUrl] },
  }
}
