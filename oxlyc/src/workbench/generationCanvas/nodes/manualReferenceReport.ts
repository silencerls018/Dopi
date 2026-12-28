import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { magicBindings } from '../model/magicReferenceBindings'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { uniqueLocalReference, type MagicReferenceFailure } from './applyMagicReferences'
import type { MagicReferenceIntent } from './magicReferenceLinks'
import { isBlockingReference } from './referenceFileChoices'

export function manualLinkCandidate(intent: MagicReferenceIntent) {
  if (!intent.structured) return intent.candidates.length === 1 ? uniqueLocalReference(intent) : undefined
  if (intent.legacyCard) return intent.candidates.length === 1 ? intent.candidates[0] : undefined
  return intent.candidates.find(row => row.url === (intent.canonicalUrl ?? intent.url))
}

export function offersReferenceChoice(intent: MagicReferenceIntent): boolean {
  return !!intent.extraVersion || intent.candidates.length > 1 || (intent.candidates.length === 1 && !manualLinkCandidate(intent))
}

/** Only offer a swap for an unmentioned frame linked by the old name matcher.
 * Never infer ownership from a node title, or detach a group, chip or explicit pin. */
export function unusedBlockingFrame(target: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[], canvasId: string) {
  if (target.kind !== 'video' || target.locked || ['queued', 'running', 'recoverable'].includes(target.status ?? '')) return
  const incoming = edges.filter(edge => edge.target === target.id)
  const edge = incoming[0]
  if (incoming.length !== 1 || edge.mode !== 'reference' || edge.viaGroupId || edge.viaPromptReference) return
  const source = nodes.find(node => node.id === edge.source)
  const url = source?.result?.url
  if (!source || source.locked || !url || !source.result?.id?.startsWith('frame-last-') || !isBlockingReference(source.title)) return
  if (target.prompt?.includes('@[asset:') || target.prompt?.match(/@(?:站位|blocking)/iu)) return
  const saved = magicBindings(target).filter(row => row.url === url)
  if (saved.length !== 1 || saved[0].nodeId !== source.id || saved[0].canvasId !== canvasId ||
    saved[0].referencePolicy || !isBlockingReference(saved[0].name)) return
  const files = target.meta?.videoAssetBindings
  if (Array.isArray(files) && files.some(row => row?.imageUrl === url && (row.referencePolicy || row.imageVersionId ||
    row.canvasId !== canvasId || row.nodeId !== source.id || !isBlockingReference(String(row.tag))))) return
  const slots = resolveReferenceSlots(target, nodes, edges).filter(slot => slot.accept.includes('image'))
  if (slots.length === 1 && slots[0].max === 1 && slots[0].slotKind === 'image_ref' && slots[0].fills[0]?.url === url) return url
}

export function referenceIssueName(intent: MagicReferenceIntent): string {
  if (intent.name) return intent.name
  try {
    const url = new URL(intent.url || '')
    if (url.protocol === 'data:' || url.protocol === 'blob:') return ''
    const file = url.pathname.split('/').pop() || ''
    return decodeURIComponent(file)
  } catch { return '' }
}

type MissingReason = 'card' | 'missingVersion' | 'missingFile' | 'foreignCard' | 'blocking' | 'storyboard' | 'audio' | 'localMediaPending' | 'unmatched' | 'notApproved'
export type ReferenceIssue = Omit<MagicReferenceFailure, 'reason'> & { reason: MagicReferenceFailure['reason'] | MissingReason }

export function missingReferenceIssue(intent: MagicReferenceIntent, projectId: string): ReferenceIssue {
  const card = parseDramaCardReference(intent.url || '')
  let reason: MissingReason = 'unmatched'
  if (intent.libraryName) reason = 'notApproved'
  else if (intent.localMediaPending) reason = 'localMediaPending'
  else if (card && card.projectId !== projectId) reason = 'foreignCard'
  else if (intent.pinnedFile) reason = 'missingFile'
  else if (card?.assetId.includes(':image:')) reason = 'missingVersion'
  else if (card) reason = 'card'
  else if (isBlockingReference(intent.name)) reason = 'blocking'
  else if (/^分镜(?:图)?$/u.test(intent.name)) reason = 'storyboard'
  else if (intent.key.startsWith('voice:') || /\.(?:mp3|wav|m4a|aac|flac|ogg|opus)(?:$|[?#])/i.test(intent.url || '')) reason = 'audio'
  return { intent, reason }
}
