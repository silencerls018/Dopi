import crypto from 'node:crypto'
import type { LibraryPrompt } from './promptLibraryTypes'
import {
  coverFingerprint, incomingMedia, promptFingerprint, referencesFingerprint,
  type SharedPrompt, type SharedPromptBundle,
} from './sharedPromptBundle'

export type PublishEdit = {
  row: LibraryPrompt
  id: string
  base: SharedPrompt | null
  text: boolean
  cover: boolean
  references: boolean
}

export type PromptSyncPlan = {
  edits: PublishEdit[]
  promotions: Map<string, string>
  conflicts: number
}

function stableId(value: string): string {
  return 'shared-' + crypto.createHash('sha256').update(value).digest('hex').slice(0, 24)
}

function forkId(row: LibraryPrompt, remoteId: string): string {
  return stableId(JSON.stringify([remoteId, row.id, promptFingerprint(row), coverFingerprint(row), referencesFingerprint(row)]))
}

/** A three-way comparison uses the last imported fingerprints as the common
 * ancestor. If both sides changed the same field, retain the local version as
 * a separate shared entry instead of choosing a winner by clock time. */
export function planPromptSync(local: LibraryPrompt[], remote: SharedPromptBundle): PromptSyncPlan {
  const byId = new Map(remote.prompts.map(item => [item.id, item]))
  const edits: PublishEdit[] = []
  const promotions = new Map<string, string>()
  let conflicts = 0
  for (const row of local) {
    const owned = row.sourceId === 'shared-prompts' && row.sharedPrompt
    const id = owned ? row.sharedPrompt!.id : stableId(row.id)
    const upstream = byId.get(id)
    if (!upstream) {
      edits.push({ row, id, base: null, text: true, cover: true, references: true })
      promotions.set(row.id, id)
      continue
    }
    if (!owned) {
      // Old private rows may have been exported by a maintainer. Exact text is
      // left private; a different version is published alongside the original.
      if (promptFingerprint(row) !== promptFingerprint(upstream)) {
        const fork = forkId(row, id)
        if (!byId.has(fork)) edits.push({ row, id: fork, base: null, text: true, cover: true, references: true })
        promotions.set(row.id, fork)
        conflicts++
      }
      continue
    }
    const metadata = row.sharedPrompt!
    const remoteMedia = incomingMedia(upstream, upstream.promptType)
    const localChanged = {
      text: promptFingerprint(row) !== metadata.fingerprint,
      cover: Boolean(metadata.localCoverEdited) || (metadata.coverFingerprint
        ? coverFingerprint(row) !== metadata.coverFingerprint : Boolean(row.mediaUrl)),
      references: Boolean(metadata.localReferencesEdited) || (metadata.referencesFingerprint
        ? referencesFingerprint(row) !== metadata.referencesFingerprint : Boolean(row.referenceImages?.length)),
    }
    const remoteChanged = {
      text: promptFingerprint(upstream) !== metadata.fingerprint,
      cover: Boolean(metadata.coverFingerprint) && coverFingerprint(remoteMedia) !== metadata.coverFingerprint,
      references: Boolean(metadata.referencesFingerprint) && referencesFingerprint(remoteMedia) !== metadata.referencesFingerprint,
    }
    const clash = (localChanged.text && remoteChanged.text && promptFingerprint(row) !== promptFingerprint(upstream))
      || (localChanged.cover && remoteChanged.cover && coverFingerprint(row) !== coverFingerprint(remoteMedia))
      || (localChanged.references && remoteChanged.references && referencesFingerprint(row) !== referencesFingerprint(remoteMedia))
      || (localChanged.cover && row.mediaUrl && row.mediaType === 'video' && upstream.promptType === 'image')
    if (clash) {
      const fork = forkId(row, id)
      if (!byId.has(fork)) edits.push({ row, id: fork, base: null, text: true, cover: true, references: true })
      promotions.set(row.id, fork)
      conflicts++
      continue
    }
    if (localChanged.text || localChanged.cover || localChanged.references) {
      edits.push({ row, id, base: upstream, ...localChanged })
      promotions.set(row.id, id)
    }
  }
  return { edits, promotions, conflicts }
}
