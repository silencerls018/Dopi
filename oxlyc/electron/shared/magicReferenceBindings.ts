import { parseDramaCardReference } from './drama/cardReference'
import { videoReferenceListRanges } from './drama/sceneAnchorReference'
import { hasBoundVideoAssetMentions } from './drama/videoCardSubmission'
import { encodeMention, parsePromptSegments, type PromptMentionKind } from './promptMentions'

/** Shared by the live renderer and the capability graph. Older imports can
 * have incomplete result objects. A non-string URL cannot own a reference. */
export type ReferenceNode = { id: string; title: string; kind: string; prompt?: string; meta?: Record<string, unknown>; result?: unknown }
export function nodeMedia(node?: ReferenceNode) {
  const result = node?.result
  if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') return
  const type = 'type' in result ? result.type : undefined
  return { url: result.url, type }
}

/** Keep the user's spelling and distinguish a name inserted by the linker from authored text. */
export type MagicReferenceBinding = {
  referencePolicy?: 'follow' | 'pinned'
  followCardId?: string
  url: string
  name: string
  canvasId: string
  nodeId: string
  addedName: boolean
  ordinal: number
}

export function magicBindings(node: ReferenceNode): MagicReferenceBinding[] {
  const value = node.meta?.magicReferenceBindings
  return Array.isArray(value) ? value.filter((item): item is MagicReferenceBinding =>
    item && typeof item.url === 'string' && typeof item.name === 'string' && Number.isInteger(item.ordinal)) : []
}

type PendingReferenceChoice = { name: string; nodeId: string; url: string } | { name: string; mediaKind: PromptMentionKind }
export type LostReference = { name: string; removedKind?: PromptMentionKind; removedNodeId?: string; removedCanvasId?: string; mirrorOf?: string }

export function pendingReferenceChoices(node: ReferenceNode): PendingReferenceChoice[] {
  const value = node.meta?.magicReferencePendingChoices
  return Array.isArray(value) ? value.filter(item => item && typeof item.name === 'string' &&
    ((typeof item.nodeId === 'string' && typeof item.url === 'string') || ['image', 'video', 'audio'].includes(item.mediaKind))) : []
}

/** The caller verifies the source canvas and node, even if the file still exists on disk. */
export function releaseDeletedVideoBindings<N extends ReferenceNode>(node: N,
  isDeleted: (source: { canvasId: string; nodeId: string; imageUrl: string }) => boolean,
  detachedDirectUrls?: ReadonlySet<string>): N {
  const saved = node.meta?.videoAssetBindings
  if (!Array.isArray(saved) || !saved.length) return node
  const pending = pendingReferenceChoices(node).filter(choice => 'mediaKind' in choice && choice.mediaKind === 'image')
  const prompt = node.prompt || ''
  const plain = node.kind === 'video' && /@(?!\[asset:)/u.test(prompt)
  if (!pending.length && !plain && !detachedDirectUrls?.size) return node
  let names: string | undefined
  let explicit: Set<string> | undefined
  const keep = saved.filter(row => {
    if (typeof row?.nodeId !== 'string' || !row.nodeId || !isDeleted(row)) return true
    if (pending.some(choice => choice.name === row.name || choice.name === row.tag)) return false
    const protectedFile = typeof row.id !== 'string' || row.id.includes(':image:') ||
      !!(row.referencePolicy || row.imageVersionId || row.replacesCardId)
    // Direct links can outlive their chips after the user clears the prompt.
    if (detachedDirectUrls?.has(row.imageUrl)) return protectedFile
    // Imported shots can remember a file before any wire or chip exists. A plain
    // @name loses that cache when its source disappears, but not an explicit look.
    if (!plain || protectedFile || !row.canvasId || !row.imageUrl || !row.name || row.tag !== row.name) return true
    names ??= videoReferenceListRanges(prompt).length ? prompt : '[素材引用]\n' + prompt
    if (!hasBoundVideoAssetMentions(names, [row])) return true
    if (!explicit) {
      explicit = new Set()
      for (const part of parsePromptSegments(prompt)) if (part.type === 'mention') {
        explicit.add(part.url)
        const card = parseDramaCardReference(part.url)
        if (card) explicit.add(card.assetId)
      }
    }
    return explicit.has(row.id) || explicit.has(row.imageUrl)
  })
  return keep.length === saved.length ? node : { ...node, meta: { ...node.meta, videoAssetBindings: keep } }
}

export function restoreMagicReferenceNames<N extends ReferenceNode>(node: N, lost: ReadonlyMap<string, LostReference>,
  remaining: readonly ReferenceNode[], localCanvasId?: string): N {
  if (!lost.size || !node.prompt && !Array.from(lost.values()).some(source => source.removedCanvasId)) return node
  let prompt = node.prompt || ''
  const bindings = magicBindings(node)
  const pending = pendingReferenceChoices(node)
  const missingNames = new Set<string>()
  const retainedOrdinals = new Map<MagicReferenceBinding, number>()
  for (const [url, source] of lost) {
    const marker = encodeMention(url)
    let start = prompt.indexOf(marker)
    let ordinal = 0
    let retained = 0
    while (start >= 0) {
      const binding = bindings.find(item => item.url === url && item.ordinal === ordinal)
      // Multiple canvases can expose the same file. Removing one direct reference
      // must not also remove a chip bound to the other owner, or a manual upload.
      if (source.removedCanvasId && (binding?.canvasId !== source.removedCanvasId || binding.nodeId !== source.removedNodeId)) {
        if (binding) retainedOrdinals.set(binding, retained)
        retained++
        ordinal++
        start = prompt.indexOf(marker, start + marker.length)
        continue
      }
      const name = binding?.name || source.name
      const end = start + marker.length
      const added = binding?.addedName ?? true
      const skip = added && prompt.startsWith(' ' + name, end) ? name.length + 1 : 0
      prompt = prompt.slice(0, start) + '@' + name + prompt.slice(end + skip)
      // Remember the intended kind so a library copy cannot silently undo a canvas deletion.
      if (source.removedKind) {
        if (!pending.some(choice => choice.name === name && 'mediaKind' in choice && choice.mediaKind === source.removedKind)) {
          pending.push({ name, mediaKind: source.removedKind })
        }
        // A category mirror can outlive the source. Keep that same file available for manual selection.
        const family = source.mirrorOf || source.removedNodeId
        if (!source.removedCanvasId || source.removedCanvasId === localCanvasId) for (const sibling of remaining) {
          if ((sibling.meta?.classificationMirrorOf || sibling.id) === family && nodeMedia(sibling)?.url === url &&
            !pending.some(choice => choice.name === name && 'nodeId' in choice && choice.nodeId === sibling.id && choice.url === url)) {
            pending.push({ name, nodeId: sibling.id, url })
          }
        }
      } else {
        missingNames.add(name)
      }
      start = prompt.indexOf(marker, start + name.length + 1)
      ordinal++
    }
  }
  const detached = new Set<string>()
  const keep = bindings.flatMap(binding => {
    const ordinal = retainedOrdinals.get(binding)
    if (ordinal !== undefined) return [{ ...binding, ordinal }]
    const source = lost.get(binding.url)
    if (!source || source.removedCanvasId && (binding.canvasId !== source.removedCanvasId || binding.nodeId !== source.removedNodeId)) return [binding]
    if (source.removedCanvasId) detached.add(binding.url)
    return []
  })
  if (prompt === (node.prompt || '') && keep.length === bindings.length) return node
  const meta = { ...node.meta, magicReferenceBindings: keep }
  // A missing file may recover. Keep existing local alternatives available for explicit selection.
  const choices = pending.filter(choice => 'mediaKind' in choice || !missingNames.has(choice.name))
  for (const candidate of remaining) {
    const url = nodeMedia(candidate)?.url
    if (url && missingNames.has(candidate.title)) choices.push({ name: candidate.title, nodeId: candidate.id, url })
  }
  if (choices.length || node.meta?.magicReferencePendingChoices) Object.assign(meta, { magicReferencePendingChoices: choices })
  return releaseDeletedVideoBindings({ ...node, ...(node.prompt !== undefined && { prompt }), meta }, row => {
    const source = lost.get(row.imageUrl)
    return source?.removedNodeId === row.nodeId && (!source.removedCanvasId || source.removedCanvasId === row.canvasId)
  }, detached)
}
