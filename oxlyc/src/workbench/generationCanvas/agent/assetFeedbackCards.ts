import type { DramaAsset } from '../../dramaAssets/model'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import { isCardFeedback, isLightingFeedback } from '../../../../electron/shared/canvasAssetFeedback'
import { cardRequestText, compactCardName, distinctiveName, feedbackCardSubject, previousCardCategory } from './feedbackCardSubject'
import type { canvasAssetFeedback } from './assetFeedback'
import { cardNameMatches } from './cardChoiceAnswer'

export { hasFeedbackCardSubject } from './feedbackCardSubject'

type Feedback = NonNullable<ReturnType<typeof canvasAssetFeedback>>
type CardIdentity = Pick<DramaAsset, 'id' | 'name' | 'canonicalName' | 'sourceName' | 'referenceAliases' | 'archived'>
  & Partial<Pick<DramaAsset, 'category'>>

function names(card: CardIdentity) {
  return [card.name, card.canonicalName, card.sourceName, ...(card.referenceAliases ?? [])]
    .filter(Boolean).map(compactCardName).filter(distinctiveName)
}

export function feedbackCardCandidates<T extends CardIdentity>(cards: readonly T[], requests: readonly string[], selectedId?: string): T[] {
  const active = cards.filter(card => !card.archived)
  for (let index = requests.length - 1; index >= 0; index--) {
    const request = requests[index]
    const chosen = /所指资产卡「([^」]+)」\[([^\]\r\n]+)\]/u.exec(request)
    if (chosen) return active.filter(card => card.id === chosen[2] && card.name === chosen[1])
    const text = cardRequestText(request)
    const subject = feedbackCardSubject(text)
    const category = subject?.category ?? (subject && previousCardCategory(requests.slice(0, index), subject.name))
    const pool = category ? active.filter(card => !card.category || card.category === category) : active
    const exact = distinctiveName(text) ? pool.filter(card => compactCardName(card.name) === text) : []
    if (exact.length) return exact
    if (subject) {
      const full = pool.filter(card => compactCardName(card.name) === subject.name)
      if (full.length) return full
      const alias = pool.filter(card => names(card).includes(subject.name))
      if (alias.length) return alias
      // Do not choose between multiple looks sharing the same shorthand.
      return pool.filter(card => names(card).some(name => name.includes(subject.name)))
    }
    const named = active.filter(card => names(card).some(name => text.includes(name)))
    if (named.length) return named
  }
  return selectedId ? active.filter(card => card.id === selectedId) : []
}

export async function resolveFeedbackCards(projectId: string, feedback: Feedback, selectedId?: string) {
  const explicitCard = isCardFeedback(feedback.mode)
  if (!explicitCard && !(feedback.mode === 'prompt' && !['canvas','chat'].includes(feedback.source ?? '') && feedback.requests.some(isLightingFeedback))) return
  const { document } = await loadDramaLibrary<LibraryDocument>(projectId)
  const assets = document?.library.assets ?? []
  let cards = feedbackCardCandidates(assets, feedback.requests, feedback.suppliedCardName ? undefined : selectedId)
  if (feedback.cardReply?.name && !feedback.cardReply.option) {
    const name = feedback.cardReply.name
    const exact = cards.filter(card => names(card).some(label => cardNameMatches(name, label, card.category)))
    const partial = cards.filter(card => names(card).some(label => label.includes(name)))
    cards = exact.length || partial.length < 2 ? exact : partial
  }
  if (feedback.cardReply?.option) {
    // Older clients could show unrelated cards from the start of the library.
    // Such a click must never spend credits on an unrelated asset.
    const proposed = feedback.cardReply.option
    const original = feedbackCardCandidates(assets, [feedback.cardReply.user.content])
    const pool = original.length ? original : assets.filter(card => !card.archived)
    cards = pool.filter(card => card.id === proposed.id && card.name === proposed.label)
    if (!cards.length && original.length > 1) cards = original
  }
  if (!explicitCard && !cards.length) return
  if (feedback.mode === 'cardGenerate' && cards.length === 1) {
    const status = document?.generation?.[cards[0].id]?.status
    if (status === 'running' || status === 'recoverable')
      throw new Error('「' + cards[0].name + '」还有正在生成或待找回的图片，请先核对已有任务。本次没有重复提交。')
  }
  const directory = assets.filter(card => !card.archived).map(({ id, category, name, canonicalName, sourceName, referenceAliases, archived }) =>
    ({ id, category, name, canonicalName, sourceName, referenceAliases, archived }))
  return { mode: isCardFeedback(feedback.mode) ? feedback.mode : 'cardDraft' as const, cards, directory }
}
