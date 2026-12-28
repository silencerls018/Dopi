import type { DramaDraftSnapshot } from '../../../electron/shared/dramaSkill'
import type { PromptReview } from '../../../electron/shared/drama/assetPromptReview'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import type { DramaLibrary } from './model'
export { promptReviewBasis, restorePromptReview, type PromptReview } from '../../../electron/shared/drama/assetPromptReview'

/** The library has a single durable review. Don't overwrite pending candidates from another selection. */
export function boardPromptReview(review: PromptReview, library: DramaLibrary, initialIds?: readonly string[]) {
  const allowed = new Set(library.assets.filter(isProductionAsset).map(asset => asset.id))
  if (initialIds === undefined) {
    // Keep old candidates available for explicit review even after their props were integrated.
    for (const change of review.changed) allowed.add(change.asset.id)
    return { ...review, wanted: review.wanted.filter(id => allowed.has(id)) }
  }
  const selected = new Set(initialIds.filter(id => allowed.has(id)))
  if (review.changed.some(change => !selected.has(change.asset.id))) return null
  const wanted = [...selected]
  const sameBatch = wanted.length === review.wanted.length && review.wanted.every(id => selected.has(id))
  if (!sameBatch && !review.changed.length) return { ...review, wanted, started: false, writing: undefined }
  return { ...review, wanted }
}

/** Queue checkbox clicks and provider completions against the same durable revision. */
export class PromptReviewCheckpoint {
  private revision: number
  private pending = Promise.resolve()
  constructor(snapshot: DramaDraftSnapshot, private save: (revision: number, review: PromptReview | null) => Promise<number>) {
    this.revision = snapshot.revision
  }
  write(review: PromptReview | null) {
    this.pending = this.pending.catch(() => {}).then(async () => { this.revision = await this.save(this.revision, review) })
    return this.pending
  }
  flush() { return this.pending }
}
