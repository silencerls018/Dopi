import { encodeMention, type PromptMentionKind } from '../../assets/promptMentions'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { getActiveCanvasGestureContext, withCanvasGestureContext, type CanvasGestureContext } from '../events/canvasGestureContext'
import { magicBindings, pendingReferenceChoices, type MagicReferenceBinding } from '../model/magicReferenceBindings'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { connectMagicReferenceCandidate, disconnectMagicReferenceUrl } from './magicReferenceConnection'
import { magicReferenceReplacement, replaceMagicReferenceOccurrences, type MagicReferenceIntent, type MagicReferenceOccurrence } from './magicReferenceLinks'

export function uniqueLocalReference(intent: MagicReferenceIntent) {
  if (intent.sceneLook === 'choose') return
  if (intent.sceneLook === 'unique' && new Set(intent.candidates.map(row => row.url)).size === 1) {
    return intent.candidates.find(row => row.currentCanvas) ?? intent.candidates[0]
  }
  if (intent.candidates.length === 1) {
    const only = intent.candidates[0]
    return only.currentCanvas || (only.canvasId === 'project-assets' && only.node.meta?.dramaAssetId) ? only : undefined
  }
  const local = intent.candidates.filter(candidate => candidate.currentCanvas)
  return local.length === 1 ? local[0] : undefined
}

export function applyMagicReferences(nodeId: string, intents: MagicReferenceIntent[]) {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(item => item.id === nodeId)
  let connected = 0, already = 0, failed = 0
  if (!node || node.locked) return { connected, already, failed }
  const prompt = node.prompt || ''
  const previous = magicBindings(node)
  const edits: { occurrence: MagicReferenceOccurrence; marker: string; binding: MagicReferenceBinding; mediaKind: PromptMentionKind }[] = []
  const replacedUrls = new Set<string>()
  // The inserted asset, its edge and the prompt chip are one edit. A failed or repeated choice makes no undo step.
  let gesture: CanvasGestureContext | undefined
  const commit = (change: () => void) => {
    if (!gesture) {
      store.captureHistory()
      const parent = getActiveCanvasGestureContext()
      gesture = { ...(parent ?? { source: 'user', txnId: crypto.randomUUID() }), suppressUndoBarriers: true }
    }
    withCanvasGestureContext(gesture, change)
  }
  for (const intent of intents) {
    if (intent.candidates.length !== 1) { failed++; continue }
    const candidate = intent.candidates[0]
    const prior = intent.structured ? previous.find(binding => binding.url === intent.url) : undefined
    const result = connectMagicReferenceCandidate(nodeId, candidate, intent.url, commit)
    if (!('nodeId' in result)) { failed++; continue }
    if (result.status === 'connected') connected++
    else already++
    const canvasId = candidate.currentCanvas ? candidate.canvasId : useProjectCanvasStore.getState().activeCanvasId
    if (intent.structured && intent.url === candidate.url && prior?.nodeId === result.nodeId && prior.canvasId === canvasId) continue
    for (const [index, occurrence] of intent.occurrences.entries()) {
      const old = intent.structured ? previous.find(binding => binding.url === intent.url && binding.ordinal === index) : undefined
      edits.push({ occurrence, marker: magicReferenceReplacement(intent, candidate), mediaKind: candidate.assetKind, binding: {
        url: candidate.url, name: old?.name || intent.name, addedName: old?.addedName ?? (!intent.structured && intent.retainName !== false),
        canvasId, nodeId: result.nodeId, ordinal: 0,
      } })
    }
    if (intent.url) replacedUrls.add(intent.url)
  }
  const live = useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
  if (live && edits.length && live.prompt === prompt) {
    // Offset changes from earlier replacements also affect the ordinal of repeated mentions.
    const bindings = previous.filter(binding => !replacedUrls.has(binding.url)).flatMap(binding => {
      const marker = encodeMention(binding.url)
      let start = -1
      for (let i = 0; i <= binding.ordinal; i++) {
        start = prompt.indexOf(marker, start + 1)
        if (start < 0) return []
      }
      return [{ start, binding }]
    })
    bindings.push(...edits.map(edit => ({ start: edit.occurrence.start, binding: edit.binding })))
    const next = replaceMagicReferenceOccurrences(prompt, edits)
    const ordered = bindings.map(({ start, binding }) => {
      const offset = edits.filter(edit => edit.occurrence.start < start).reduce((sum, edit) => sum + edit.marker.length - edit.occurrence.text.length, start)
      return { ...binding, ordinal: next.slice(0, offset).split(encodeMention(binding.url)).length - 1 }
    })
    const pending = pendingReferenceChoices(live).filter(choice => !edits.some(edit => edit.binding.name === choice.name &&
      (!('mediaKind' in choice) || choice.mediaKind === edit.mediaKind)))
    commit(() => {
      store.updateNode(nodeId, { prompt: next, meta: { ...live.meta, magicReferenceBindings: ordered,
        ...(live.meta?.magicReferencePendingChoices ? { magicReferencePendingChoices: pending } : {}) } })
      for (const url of replacedUrls) if (!next.includes(encodeMention(url))) disconnectMagicReferenceUrl(nodeId, url)
    })
  }
  return { connected, already, failed }
}
