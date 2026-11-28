import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { archetypeModeChoices, currentArchetypeMode, resolveArchetypeForModel } from './controls/archetypeMeta'
import { usesInlineNodeComposer } from './inlineComposerLayout'

type GenerationModeNode = Pick<GenerationCanvasNode, 'kind' | 'meta'>
type Presentation = ReturnType<typeof resolveModes>
const cache = new WeakMap<NonNullable<GenerationModeNode['meta']>, Presentation>()

function resolveModes(meta: NonNullable<GenerationModeNode['meta']>) {
  const archetype = resolveArchetypeForModel({ modelKey: String(meta.modelKey || ''), modelAlias: String(meta.modelAlias || ''), vendorKey: String(meta.modelVendor || meta.vendor || ''), meta })
  if (!archetype) return null
  return { archetype, choices: archetypeModeChoices(archetype), activeId: currentArchetypeMode(archetype, meta).id }
}

/** No catalog subscriptions or editors for dormant nodes. */
export function inlineGenerationModes(node: GenerationModeNode): Presentation {
  if (!usesInlineNodeComposer(node) || !node.meta) return null
  if (cache.has(node.meta)) return cache.get(node.meta)!
  const result = resolveModes(node.meta)
  cache.set(node.meta, result)
  return result
}
