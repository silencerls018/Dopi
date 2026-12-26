import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveArchetypeForModel, currentArchetypeMode, currentArchetypeVariant, archetypeModeParams } from './controls/archetypeMeta'
import { specializeArchetypeForVariant } from '../../../config/modelArchetypes'
import { parameterGroup, parameterGroupOrder, parameterLabel, parameterValue, parameterEnabled } from './groupedParameterModel'
import type { DynamicModelControl } from './controls/parameterControlModel'
import { inlineParameterSummary } from './inlineComposerLayout'

type Presentation = { parts: string[]; audio?: boolean; nativeCount?: string; advanced: boolean }
const cache = new WeakMap<Record<string, unknown>, Presentation>()
/** Dormant nodes read immutable metadata only, without subscribing to the model catalog. */
export function inlineParameterPresentation(node: Pick<GenerationCanvasNode, 'kind' | 'meta'>): Presentation {
  const meta = node.meta || {}
  const cached = cache.get(meta)
  if (cached) return cached
  const archetype = resolveArchetypeForModel({ modelKey: String(meta.modelKey || ''), modelAlias: String(meta.modelAlias || ''), vendorKey: String(meta.modelVendor || meta.vendor || ''), meta })
  const specialized = archetype ? specializeArchetypeForVariant(archetype, currentArchetypeVariant(archetype, meta)?.id) : null
  const controls: DynamicModelControl[] = specialized ? archetypeModeParams(currentArchetypeMode(specialized, meta), meta).map(control => ({ ...control, binding: 'parameter' })) : []
  const presentation = parameterPresentation(controls, meta, Boolean(archetype?.variants?.length) || !archetype)
  if (!controls.length) presentation.parts = inlineParameterSummary(meta, node.kind === 'video').map(part => part.value)
  cache.set(meta, presentation)
  return presentation
}

function parameterPresentation(controls: DynamicModelControl[], meta: Record<string, unknown>, hasAdvanced: boolean): Presentation {
  const audio = controls.find(control => parameterGroup(control) === 'audio')
  const count = controls.find(control => parameterGroup(control) === 'count')
  return {
    parts: controls.filter(control => ['ratio', 'background', 'resolution', 'duration'].includes(parameterGroup(control)))
      .sort((a, b) => parameterGroupOrder.indexOf(parameterGroup(a)) - parameterGroupOrder.indexOf(parameterGroup(b)))
      .map(control => parameterLabel(control, meta)).filter(Boolean),
    audio: audio ? parameterEnabled(parameterValue(audio, meta)) : undefined,
    nativeCount: count ? parameterValue(count, meta) : undefined,
    advanced: hasAdvanced || controls.some(control => parameterGroup(control) === 'advanced'),
  }
}

/** Reuse the selected node's catalog-derived view when it becomes dormant. */
export function rememberInlineParameterPresentation(meta: Record<string, unknown>, controls: DynamicModelControl[], hasAdvanced: boolean): void {
  cache.set(meta, parameterPresentation(controls, meta, hasAdvanced))
}
