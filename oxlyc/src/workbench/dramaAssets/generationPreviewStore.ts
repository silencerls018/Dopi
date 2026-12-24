import type { PendingImageWriting } from './generationPreviewSession'
import { matchesPreviewTarget } from './generationPreviewTarget'
import type { LibraryDocument } from './librarySession'

// Keep the first entry in the original field so single-preview projects need no migration.
export function pendingImageWritings(doc: LibraryDocument) {
  return doc.pendingImageWriting ? [doc.pendingImageWriting, ...(doc.additionalImageWritings ?? [])]
    : doc.additionalImageWritings ?? []
}

function withPreviews(doc: LibraryDocument, [first, ...rest]: PendingImageWriting[]): LibraryDocument {
  const { pendingImageWriting: _first, additionalImageWritings: _rest, ...other } = doc
  return { ...other, ...(first && { pendingImageWriting: first }), ...(rest.length && { additionalImageWritings: rest }) }
}

/** Update a checkpoint in the same revision as the associated library change.
 * Returning undefined removes only that checkpoint. Detached targets keep their edits. */
export function mapPendingImageWritings(doc: LibraryDocument,
  transform: (saved: PendingImageWriting) => PendingImageWriting | undefined): LibraryDocument {
  const before = pendingImageWritings(doc)
  const next = before.map(transform)
  if (next.every((item, i) => item === before[i])) return doc
  return withPreviews(doc, next.filter((item): item is PendingImageWriting => !!item))
}

export function startPendingImageWriting(doc: LibraryDocument, saved: PendingImageWriting, previous?: string) {
  const entries = pendingImageWritings(doc)
  const index = entries.findIndex(item => matchesPreviewTarget(item.context, saved.context))
  if (index >= 0) {
    if (entries[index].id !== previous) throw new Error('该资产的预览已更新，请重新打开资产库。')
    return withPreviews(doc, entries.map((item, i) => i === index ? saved : item))
  }
  return withPreviews(doc, [...entries, saved])
}

export function removePendingImageWriting(doc: LibraryDocument, id: string) {
  return mapPendingImageWritings(doc, item => item.id === id ? undefined : item)
}
