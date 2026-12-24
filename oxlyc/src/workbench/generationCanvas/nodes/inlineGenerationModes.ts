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

function doubaoAspectMismatch(params?: Record<string, unknown>) {
  if (!params) return
  const { requestedAspectRatio, actualAspectRatio, actualWidth, actualHeight } = params
  const ratio = /^[1-9]\d*:[1-9]\d*$/
  if (typeof requestedAspectRatio !== 'string' || !ratio.test(requestedAspectRatio)
    || typeof actualAspectRatio !== 'string' || !ratio.test(actualAspectRatio) || requestedAspectRatio === actualAspectRatio
    || typeof actualWidth !== 'number' || !Number.isSafeInteger(actualWidth) || actualWidth <= 0
    || typeof actualHeight !== 'number' || !Number.isSafeInteger(actualHeight) || actualHeight <= 0) return
  return { requestedAspectRatio, actualAspectRatio, actualWidth, actualHeight }
}

/** Keep receipt notices tied to the displayed result when the user changes
 * the model, framing or references for the next run. */
export function doubaoMediaNotices(node: Pick<GenerationCanvasNode, 'kind' | 'meta' | 'result'>) {
  const key = String(node.meta?.modelKey || '')
  const billingWarning = key.startsWith('doubao-native-image/seedream-') && key !== 'doubao-native-image/seedream-5.5'
    && inlineGenerationModes(node)?.activeId === 'image_edit'
  const receipt = node.result?.provenance
  const requested = receipt?.params?.requestedModelKey
  const actualModel = (receipt?.provider === 'doubao-native-image' || receipt?.provider === 'doubao-native-video') && receipt.modelKey
    && typeof requested === 'string' && requested.trim() && requested !== receipt.modelKey
    ? receipt.modelVersion?.trim() : undefined
  const aspectMismatch = receipt?.provider === 'doubao-native-image' ? doubaoAspectMismatch(receipt.params) : undefined
  const referenceMismatch = node.result?.type === 'image' && receipt?.provider === 'doubao-native-image'
    && receipt.params?.referenceMismatch === true
  return { billingWarning, actualModel, aspectMismatch, referenceMismatch }
}
