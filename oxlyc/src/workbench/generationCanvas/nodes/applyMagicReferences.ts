import { encodeMention, type PromptMentionKind } from '../../assets/promptMentions'
import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'
import { videoReferenceListRanges } from '../../../../electron/shared/drama/sceneAnchorReference'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { getActiveCanvasGestureContext, withCanvasGestureContext, type CanvasGestureContext } from '../events/canvasGestureContext'
import { magicBindings, pendingReferenceChoices, type MagicReferenceBinding } from '../model/magicReferenceBindings'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { connectMagicReferenceCandidate, disconnectMagicReferenceUrl } from './magicReferenceConnection'
import { magicReferenceReplacement, replaceMagicReferenceOccurrences, type MagicReferenceIntent, type MagicReferenceOccurrence } from './magicReferenceLinks'
import { referenceSourceLookup } from './magicReferenceSources'
import { distinctReferenceFiles } from './referenceFileChoices'
import { retiredImageSlot } from './videoImageRelink'

type ConnectionFailure = Exclude<ReturnType<typeof connectMagicReferenceCandidate>, { nodeId: string }>['status']
export type MagicReferenceFailure = { intent: MagicReferenceIntent; reason: ConnectionFailure; singleImageTitle?: string }

export function uniqueLocalReference(intent: MagicReferenceIntent) {
  if (!intent.structured && intent.connectedKey) {
    const connected = intent.candidates.find(row => row.key === intent.connectedKey)
    if (connected) return connected
  }
  if (intent.sceneLook === 'choose') return
  if (!intent.structured || intent.pinnedFile) {
    const files = distinctReferenceFiles(intent.candidates, intent.connectedKey)
    if (files.length === 1 && (intent.pinnedFile || files[0].canvasId !== 'project-assets')) return files[0]
  }
  if (intent.canonicalUrl && intent.candidates.length && intent.candidates.every(row => row.url === intent.canonicalUrl)) {
    return intent.candidates.find(row => row.currentCanvas) ?? intent.candidates[0]
  }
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

export function applyMagicReferences(nodeId: string, intents: MagicReferenceIntent[], options: { undo?: boolean; automatic?: boolean; replaceFrameUrl?: string } = {}) {
  const store = useGenerationCanvasStore.getState()
  const target = store.nodes.find(item => item.id === nodeId)
  let connected = 0, already = 0
  const failures: MagicReferenceFailure[] = []
  if (!target || target.locked) {
    for (const intent of intents) failures.push({ intent, reason: 'unavailable' })
    return { connected, already, failed: failures.length, failures }
  }
  const { activeCanvasId, canvases } = useProjectCanvasStore.getState()
  const sources = referenceSourceLookup(activeCanvasId, store.nodes, canvases)
  const node = options.automatic ? target : sources.clean(target)
  if (node !== target) store.updateNode(nodeId, { prompt: node.prompt, meta: node.meta }, { undo: false })
  const prompt = node.prompt || ''
  const sections = videoReferenceListRanges(prompt)
  const previous = magicBindings(node)
  const edits: { occurrence: MagicReferenceOccurrence; marker: string; binding: MagicReferenceBinding; mediaKind: PromptMentionKind }[] = []
  let videoBindings = Array.isArray(node.meta?.videoAssetBindings) ? node.meta.videoAssetBindings : []
  let changedVideoBindings = false
  const replacedUrls = new Set<string>()
  // The inserted asset, its edge and the prompt chip are one edit. A failed or repeated choice makes no undo step.
  let gesture: CanvasGestureContext | undefined
  const commit = (change: () => void) => {
    if (!gesture) {
      if (options.undo !== false) store.captureHistory()
      const parent = getActiveCanvasGestureContext()
      gesture = { ...(parent ?? { source: options.undo === false ? 'runtime' : 'user', txnId: crypto.randomUUID() }), suppressUndoBarriers: true }
    }
    withCanvasGestureContext(gesture, change)
  }
  for (const intent of intents) {
    if (intent.candidates.length !== 1) { failures.push({ intent, reason: 'unavailable' }); continue }
    const candidate = intent.candidates[0]
    const prior = intent.structured ? previous.find(binding => binding.url === intent.url) : undefined
    const cardId = candidate.publishedCardId
    const logicalId = intent.legacyCard && intent.url ? parseDramaCardReference(intent.url)?.assetId : undefined
    const follow = !!cardId && options.automatic === true && !cardId.includes(':image:') && (prior?.referencePolicy==='follow' && prior.followCardId===cardId ||
      !intent.pinnedFile && !intent.localCardReplacement && (!intent.structured || logicalId === cardId) &&
      (candidate.canvasId==='project-assets' || candidate.node.meta?.dramaFollowCardId===cardId || intent.followCardId === cardId))
    const policy = cardId ? {referencePolicy:follow?'follow' as const:'pinned' as const} : {}
    const replaceFrame = intents.length === 1 && !options.automatic && !intent.url && !intent.structured && options.replaceFrameUrl
    const retired = !replaceFrame && retiredImageSlot(node, intent, candidate, previous, sources, store.nodes, store.edges)
    const result = connectMagicReferenceCandidate(nodeId, candidate, replaceFrame || retired || intent.url, commit)
    if (!('nodeId' in result)) {
      failures.push({ intent, reason: result.status, ...(result.status === 'full' && { singleImageTitle: result.singleImageTitle }) })
      continue
    }
    if (result.status === 'connected') connected++
    else already++
    if (retired) replacedUrls.add(retired)
    if (replaceFrame) {
      replacedUrls.add(replaceFrame)
      videoBindings = videoBindings.filter(row => row?.imageUrl !== replaceFrame)
      changedVideoBindings = true
    }
    const canvasId = result.sourceCanvasId ?? (candidate.currentCanvas ? candidate.canvasId : activeCanvasId)
    if (follow && !result.sourceCanvasId && !candidate.currentCanvas && !store.nodes.some(old => old.id===result.nodeId)) {
      const created = useGenerationCanvasStore.getState().nodes.find(old=>old.id===result.nodeId)
      if (created) commit(()=>store.updateNode(created.id,{meta:{...created.meta,dramaFollowCardId:cardId}},{undo:false}))
    }
    const plainVideoReference = !intent.structured && node.kind === 'video'
    const plainSectionImage = plainVideoReference &&
      intent.occurrences.some(o => sections.some(section => o.start >= section.start && o.end <= section.end))
    let bindingMoved = false
    if (intent.occurrences.length && candidate.assetKind === 'image') {
      // Drop stale imported IDs only after the new file is connected. The author may have used a shorter alias.
      const template = intent.templateSource
      if (template) {
        const kept = videoBindings.filter(row => row?.id !== template.id || row.nodeId !== template.nodeId ||
          row.canvasId !== template.canvasId || row.imageUrl || row.referencePolicy || row.imageVersionId || row.replacesCardId)
        if (kept.length !== videoBindings.length) {
          videoBindings = kept
          changedVideoBindings = true
        }
      }
      const oldCard = (intent.localCardReplacement || intent.pinnedFile) && intent.url ? parseDramaCardReference(intent.url)?.assetId : undefined
      const sameFile = (url: unknown, other: string | undefined) => typeof url === 'string' && !!other &&
        referenceFileKey('image', url) === referenceFileKey('image', other)
      const named = (row: (typeof videoBindings)[number]) => row?.tag === intent.name || row?.name === intent.name
      const sameUrlBindings = !plainVideoReference && !oldCard && intent.url ? videoBindings.filter(row => sameFile(row?.imageUrl, intent.url)) : []
      const replaces = (row: (typeof videoBindings)[number]) => !!row && (oldCard
        ? row.id === oldCard || row.replacesCardId === oldCard : plainVideoReference ?
          named(row) && (intent.libraryName || !row.imageUrl || sameFile(row.imageUrl, candidate.url) || sameFile(row.imageUrl, intent.url)) :
          sameUrlBindings.includes(row) && (sameUrlBindings.length === 1 || named(row)))
      const original = videoBindings.find(replaces)
      const replacesCardId = oldCard || original?.replacesCardId
      if (plainSectionImage || template || replacesCardId || original || follow && node.kind==='video') {
        const versionId = candidate.publishedImageVersionId || candidate.node.meta?.dramaImageVersionId
        const id = original?.id && original.id === versionId ? original.id :
          candidate.publishedCardId || candidate.node.meta?.dramaAssetId || candidate.node.meta?.assetId
        const chosen = { id: typeof id === 'string' && id ? id : 'node:' + canvasId + ':' + result.nodeId,
          name: candidate.title, tag: intent.name, ...(replacesCardId && { replacesCardId }),
          imageUrl: candidate.url, nodeId: result.nodeId, canvasId, ...policy }
        bindingMoved = !original || videoBindings.some(row => replaces(row) && (row.id !== chosen.id || row.name !== chosen.name ||
          !row.tag || row.imageUrl !== chosen.imageUrl || row.nodeId !== result.nodeId || row.canvasId !== canvasId || row.replacesCardId !== replacesCardId ||
          !!cardId && row.referencePolicy !== policy.referencePolicy))
        if (bindingMoved) {
          videoBindings = original ? videoBindings.map(row => replaces(row) ? { ...row, ...chosen, tag: row.tag || chosen.tag } : row) : [...videoBindings, chosen]
          changedVideoBindings = true
        }
      }
    }
    if (!bindingMoved && intent.structured && intent.url === candidate.url && prior?.nodeId === result.nodeId && prior.canvasId === canvasId) continue
    for (const [index, occurrence] of intent.occurrences.entries()) {
      const old = intent.structured ? previous.find(binding => binding.url === intent.url && binding.ordinal === index) : undefined
      edits.push({ occurrence, marker: magicReferenceReplacement(intent, candidate), mediaKind: candidate.assetKind, binding: {
        url: candidate.url, name: old && !(candidate.approvedBaseCardId && old.url !== candidate.url) ? old.name : intent.name,
        addedName: old?.addedName ?? (!intent.structured && intent.retainName !== false),
        canvasId, nodeId: result.nodeId, ordinal: 0, ...policy, ...(follow && { followCardId: cardId }),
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
        ...(changedVideoBindings && { videoAssetBindings: videoBindings }),
        ...(intents.some(intent => intent.legacyCard) && { verifyVideoCardMentions: true }),
        ...(live.meta?.magicReferencePendingChoices ? { magicReferencePendingChoices: pending } : {}) } })
      for (const url of replacedUrls) if (!next.includes(encodeMention(url))) disconnectMagicReferenceUrl(nodeId, url)
    })
  }
  return { connected, already, failed: failures.length, failures }
}
