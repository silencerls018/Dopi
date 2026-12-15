import type { DramaAsset } from '../../dramaAssets/model'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import { isLightingFeedback } from '../../../../electron/shared/canvasAssetFeedback'
import { revisionSubject } from '../../../../electron/shared/canvasPromptRevision'
import type { canvasAssetFeedback } from './assetFeedback'

type Feedback = NonNullable<ReturnType<typeof canvasAssetFeedback>>
type CardIdentity = Pick<DramaAsset, 'id' | 'name' | 'canonicalName' | 'sourceName' | 'referenceAliases' | 'archived'>
const compact = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')

export function feedbackCardCandidates<T extends CardIdentity>(cards: readonly T[], requests: readonly string[], selectedId?: string): T[] {
  const active = cards.filter(card => !card.archived)
  for (const request of [...requests].reverse()) {
    const chosen = /所指资产卡「([^」]+)」\[([^\]\r\n]+)\]/u.exec(request)
    if (chosen) return active.filter(card => card.id === chosen[2] && card.name === chosen[1])
    const text = compact(request.split(/[。！？!?，,；;\n]|而是/u).filter(part => !/^(?:我)?(?:不是(?:要|让)?|不用|不要|不必|别)/u.test(part.trim())).join('，'))
    const exact = active.filter(card => compact(card.name) === text)
    if (exact.length) return exact
    const names = (card: T) => [card.name, card.canonicalName, card.sourceName, ...(card.referenceAliases ?? [])].filter(Boolean).map(compact)
    const named = active.filter(card => names(card).some(name => text.includes(name)))
    if (named.length) return named
    // A location name can be just the shared part of multiple named looks.
    const subject = revisionSubject(text)
    if (subject) {
      const related = active.filter(card => names(card).some(name => name.includes(subject)))
      if (related.length) return related
      return []
    }
  }
  return selectedId ? active.filter(card => card.id === selectedId) : []
}

export async function resolveFeedbackCards(projectId: string, feedback: Feedback, selectedId?: string) {
  const explicitCard = feedback.mode === 'cardDraft' || feedback.mode === 'cardWrite'
  if (!explicitCard && !(feedback.mode === 'prompt' && !['canvas','chat'].includes(feedback.source ?? '') && feedback.requests.some(isLightingFeedback))) return
  const { document } = await loadDramaLibrary<LibraryDocument>(projectId)
  const assets = document?.library.assets ?? []
  const cards = feedback.suppliedCardName ? feedbackCardCandidates(assets, feedback.requests.slice(-1)) : feedbackCardCandidates(assets, feedback.requests, selectedId)
  if (!explicitCard && !cards.length) return
  const directory = assets.filter(card => !card.archived).map(({ id, name, canonicalName, sourceName, referenceAliases, archived }) =>
    ({ id, name, canonicalName, sourceName, referenceAliases, archived }))
  return { mode: feedback.mode === 'cardWrite' ? 'cardWrite' as const : 'cardDraft' as const, cards, directory }
}
