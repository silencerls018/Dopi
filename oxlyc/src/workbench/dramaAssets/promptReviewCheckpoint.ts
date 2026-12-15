import type { DramaDraftSnapshot } from '../../../electron/shared/dramaSkill'
import type { PromptReview } from '../../../electron/shared/drama/assetPromptReview'
export { promptReviewBasis, restorePromptReview, type PromptReview } from '../../../electron/shared/drama/assetPromptReview'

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
