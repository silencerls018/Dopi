import { canReviewDramaImages, selectDramaImage } from './generation'
import type { LibraryDocument } from './librarySession'

export type CandidateChoice = { key: string; previous?: string }
export type CandidateReviewChoices = Record<string, CandidateChoice>

function sameChoice(a?: CandidateChoice, b?: CandidateChoice) {
  return a?.key === b?.key && a?.previous === b?.previous
}

export function candidateImage(doc: LibraryDocument, projectId: string, id: string, choice: CandidateChoice) {
  const record = doc.generation[id]
  if (!canReviewDramaImages(record) || record.selected?.mediaKey !== choice.previous ||
      !doc.library.assets.some(a => a.id === id && !a.archived)) return
  return record.history.find(image => image.projectId === projectId && image.mediaKey === choice.key && image.url)
}

function assertUnchanged(doc: LibraryDocument, id: string, expected?: CandidateChoice) {
  if (!sameChoice(doc.candidateReviewChoices?.[id], expected)) throw Error('这项选图已更新，请核对后再试。')
}

export function setCandidateChoice(doc: LibraryDocument, projectId: string, id: string,
  expected: CandidateChoice | undefined, next?: CandidateChoice): LibraryDocument {
  assertUnchanged(doc, id, expected)
  if (next && !candidateImage(doc, projectId, id, next)) throw Error('候选图或定稿已变化，请重新选择。')
  const choices = { ...doc.candidateReviewChoices }
  if (next) choices[id] = next
  else delete choices[id]
  return { ...doc, candidateReviewChoices: choices }
}

/** Validate the copies shown for this scope before changing any final or removing its draft. */
export function commitCandidateChoices(doc: LibraryDocument, projectId: string, shown: CandidateReviewChoices): LibraryDocument {
  const choices = { ...doc.candidateReviewChoices }
  const generation = { ...doc.generation }
  for (const [id, choice] of Object.entries(shown)) {
    assertUnchanged(doc, id, choice)
    const image = candidateImage(doc, projectId, id, choice)
    if (!image) throw Error('候选图或定稿已变化，请核对后再保存。')
    generation[id] = selectDramaImage(generation[id], image)
    delete choices[id]
  }
  return { ...doc, generation, candidateReviewChoices: choices }
}
