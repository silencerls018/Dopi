/** Only the submission host can attest that a specific draft is available for repair. */
export class DramaSubmissionRepair extends Error {
  constructor(message: string, readonly taskId: string, readonly unitId: string, readonly revision: number,
    readonly performed: 'draft_saved' | 'draft_retained', cause: unknown) {
    super(message, { cause })
  }
}

export const DRAMA_REPAIR_REQUIRED = 'drama_repair_required'
