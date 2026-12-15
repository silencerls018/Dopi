import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { uniqueLocalReference, type MagicReferenceFailure } from './applyMagicReferences'
import type { MagicReferenceIntent } from './magicReferenceLinks'
import { isBlockingReference } from './referenceFileChoices'

export function manualLinkCandidate(intent: MagicReferenceIntent) {
  if (!intent.structured) return intent.candidates.length === 1 ? uniqueLocalReference(intent) : undefined
  if (intent.legacyCard) return intent.candidates.length === 1 ? intent.candidates[0] : undefined
  return intent.candidates.find(row => row.url === (intent.canonicalUrl ?? intent.url))
}

export function offersReferenceChoice(intent: MagicReferenceIntent): boolean {
  return intent.candidates.length > 1 || (intent.candidates.length === 1 && !manualLinkCandidate(intent))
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

type MissingReason = 'card' | 'missingVersion' | 'missingFile' | 'foreignCard' | 'blocking' | 'storyboard' | 'audio' | 'localMediaPending' | 'unmatched'
export type ReferenceIssue = { intent: MagicReferenceIntent; reason: MagicReferenceFailure['reason'] | MissingReason }

export function missingReferenceIssue(intent: MagicReferenceIntent, projectId: string): ReferenceIssue {
  const card = parseDramaCardReference(intent.url || '')
  let reason: MissingReason = 'unmatched'
  if (intent.localMediaPending) reason = 'localMediaPending'
  else if (card && card.projectId !== projectId) reason = 'foreignCard'
  else if (intent.pinnedFile) reason = 'missingFile'
  else if (card?.assetId.includes(':image:')) reason = 'missingVersion'
  else if (card) reason = 'card'
  else if (isBlockingReference(intent.name)) reason = 'blocking'
  else if (/^分镜(?:图)?$/u.test(intent.name)) reason = 'storyboard'
  else if (intent.key.startsWith('voice:') || /\.(?:mp3|wav|m4a|aac|flac|ogg|opus)(?:$|[?#])/i.test(intent.url || '')) reason = 'audio'
  return { intent, reason }
}
