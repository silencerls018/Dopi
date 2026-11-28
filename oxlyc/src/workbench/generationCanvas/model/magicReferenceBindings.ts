import { encodeMention, type PromptMentionKind } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from './generationCanvasTypes'

/** Keep the user's spelling and distinguish a name inserted by the linker from authored text. */
export type MagicReferenceBinding = {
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
export type LostReference = { name: string; removedKind?: PromptMentionKind }

export function pendingReferenceChoices(node: GenerationCanvasNode): PendingReferenceChoice[] {
  const value = node.meta?.magicReferencePendingChoices
  return Array.isArray(value) ? value.filter(item => item && typeof item.name === 'string' &&
    ((typeof item.nodeId === 'string' && typeof item.url === 'string') || ['image', 'video', 'audio'].includes(item.mediaKind))) : []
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
      // A deliberate deletion leaves this mention for manual selection. Library copies can acquire new node IDs.
      if (source.removedKind) {
        if (!pending.some(choice => choice.name === name && 'mediaKind' in choice && choice.mediaKind === source.removedKind)) {
          pending.push({ name, mediaKind: source.removedKind })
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
  return { ...node, prompt, meta }
}
