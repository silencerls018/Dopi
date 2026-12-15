import type { ModelOption } from '../../config/models'
import { blockingReferencePlaceholder, type BlockingModelInputs } from '../../../electron/shared/blockingGeneration'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { buildNodeModelChangePatch } from '../generationCanvas/nodes/buildNodeModelChangePatch'
import { resolveArchetypeForOption, resolveRenderedControls } from '../generationCanvas/nodes/nodeModelArchetype'
import { fixedGenerationOutputCount } from '../generationCanvas/nodes/generationVariantCount'
import { generationControlPatch } from '../generationCanvas/components/generationSettingsModel'
import { parameterGroup } from '../generationCanvas/nodes/groupedParameterModel'
import { isParameterControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { applyArchetypeModeSwitch } from '../generationCanvas/nodes/controls/archetypeMeta'
import { buildCatalogTaskRequest } from '../generationCanvas/runner/catalogTaskActions'
import { comfyWorkflowTakesPrompt } from '../generationCanvas/runner/promptRequirement'
import { dramaCatalogAcceptsReferences, dramaImageMode, dramaWorkflowReferenceSlots } from './imageGenerationSettings'

// Prepare the same provider-specific wire parameters as an ordinary canvas image.
// The main process binds the real reference only after the opening image is saved.
export function buildBlockingModelInputs(option: ModelOption): BlockingModelInputs {
  const result: BlockingModelInputs = {}
  if (
    !option.vendor ||
    (fixedGenerationOutputCount(option.meta) ?? 1) > 1 ||
    comfyWorkflowTakesPrompt(option.meta) === false
  )
    return result
  const archetype = resolveArchetypeForOption(option)
  const slots = dramaWorkflowReferenceSlots(option.meta)
  for (const slot of ['A', 'B'] as const) {
    const references = slot === 'B' ? [blockingReferencePlaceholder] : []
    const node: GenerationCanvasNode = {
      id: 'blocking-preview',
      kind: 'image',
      title: '人物站位图',
      prompt: '人物站位图',
      position: { x: 0, y: 0 },
    }
    node.meta = buildNodeModelChangePatch({
      node,
      nodes: [node],
      edges: [],
      modelOptions: [option],
      value: option.value,
      vendor: option.vendor,
    }).meta
    if (archetype) {
      const mode = dramaImageMode(archetype, references.length)
      if (!mode) continue
      node.meta = applyArchetypeModeSwitch(node.meta, archetype, mode.id)
    } else {
      if (!dramaCatalogAcceptsReferences(option.meta, references.length) || (!references.length && slots?.length))
        continue
      if (references.length && slots?.length) node.meta[slots[0].key] = blockingReferencePlaceholder
    }
    const quantity = resolveRenderedControls(option, node.meta, true, false).find(
      (control) => parameterGroup(control) === 'count',
    )
    if (quantity) {
      const one =
        isParameterControl(quantity) && quantity.type === 'number'
          ? (quantity.min ?? 1) <= 1 && (quantity.max ?? 1) >= 1
          : quantity.options.some((choice) => Number(typeof choice === 'string' ? choice : choice.value) === 1)
      if (!one) continue
      Object.assign(node.meta, generationControlPatch(quantity, '1'))
    }
    const { request } = buildCatalogTaskRequest(node, {
      references: { referenceImages: references },
      preservePrompt: true,
      origin: { projectId: '', canvasId: '', sceneName: '', nodeTitle: node.title },
    })
    const { prompt: _prompt, extras = {}, kind, ...params } = request
    if (kind !== 'image_edit' && kind !== 'text_to_image') continue
    result[slot] = { ...params, kind, extras }
  }
  return result
}
