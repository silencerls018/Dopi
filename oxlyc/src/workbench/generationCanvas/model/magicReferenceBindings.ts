import { encodeMention, type PromptMentionKind } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from './generationCanvasTypes'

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

export function magicBindings(node: GenerationCanvasNode): MagicReferenceBinding[] {
  const value = node.meta?.magicReferenceBindings
  return Array.isArray(value) ? value.filter((item): item is MagicReferenceBinding =>
    item && typeof item.url === 'string' && typeof item.name === 'string' && Number.isInteger(item.ordinal)) : []
}

type PendingReferenceChoice = { name: string; nodeId: string; url: string } | { name: string; mediaKind: PromptMentionKind }
export type LostReference = { name: string; removedKind?: PromptMentionKind; removedNodeId?: string; mirrorOf?: string }

export function pendingReferenceChoices(node: GenerationCanvasNode): PendingReferenceChoice[] {
  const value = node.meta?.magicReferencePendingChoices
  return Array.isArray(value) ? value.filter(item => item && typeof item.name === 'string' &&
    ((typeof item.nodeId === 'string' && typeof item.url === 'string') || ['image', 'video', 'audio'].includes(item.mediaKind))) : []
}

/** A deleted canvas reference releases its saved file pin as well as its prompt chip. */
export function releaseDeletedVideoBindings(node: GenerationCanvasNode,
  isDeleted: (source: { canvasId: string; nodeId: string; imageUrl: string }) => boolean): GenerationCanvasNode {
  const saved = node.meta?.videoAssetBindings
  if (!Array.isArray(saved) || !saved.length) return node
  const pending = pendingReferenceChoices(node).filter(choice => 'mediaKind' in choice && choice.mediaKind === 'image')
  if (!pending.length) return node
  const keep = saved.filter(row => !row || typeof row.nodeId !== 'string' ||
    !pending.some(choice => choice.name === row.name || choice.name === row.tag) || !isDeleted(row))
  return keep.length === saved.length ? node : { ...node, meta: { ...node.meta, videoAssetBindings: keep } }
}

export function restoreMagicReferenceNames(node: GenerationCanvasNode, lost: ReadonlyMap<string, LostReference>, remaining: readonly GenerationCanvasNode[]): GenerationCanvasNode {
  if (!lost.size || !node.prompt) return node
  let prompt = node.prompt
  const bindings = magicBindings(node)
  const pending = pendingReferenceChoices(node)
  const missingNames = new Set<string>()
  for (const [url, source] of lost) {
    const marker = encodeMention(url)
    let start = prompt.indexOf(marker)
    let ordinal = 0
    while (start >= 0) {
      const binding = bindings.find(item => item.url === url && item.ordinal === ordinal)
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
        for (const sibling of remaining) {
          if ((sibling.meta?.classificationMirrorOf || sibling.id) === family && sibling.result?.url === url &&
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
  const keep = bindings.filter(binding => !lost.has(binding.url))
  if (prompt === node.prompt && keep.length === bindings.length) return node
  const meta = { ...node.meta, magicReferenceBindings: keep }
  // A missing file may recover. Keep existing local alternatives available for explicit selection.
  const choices = pending.filter(choice => 'mediaKind' in choice || !missingNames.has(choice.name))
  for (const candidate of remaining) {
    const url = candidate.result?.url
    if (url && missingNames.has(candidate.title)) choices.push({ name: candidate.title, nodeId: candidate.id, url })
  }
  if (choices.length || node.meta?.magicReferencePendingChoices) Object.assign(meta, { magicReferencePendingChoices: choices })
  return releaseDeletedVideoBindings({ ...node, prompt, meta }, row => lost.get(row.imageUrl)?.removedNodeId === row.nodeId)
}
