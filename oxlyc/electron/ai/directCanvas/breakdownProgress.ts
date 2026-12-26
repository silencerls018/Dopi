import type { CoreMessage } from 'ai'
import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from '../../shared/dramaAnalysisTool'

type Row = Record<string, unknown>
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const followup = new Set(['status', 'next', 'material', 'reference', 'submit'])

/** Extend only a host-confirmed breakdown, never the general-purpose tool loop.
 * A lookup, a saved draft and an idempotent replay are not completed units. */
export class BreakdownProgress {
  private task?: { id: string; total: number; completed: number; revision: number }
  private preamble?: number
  private accepted = 0
  private lastProgress = 0

  allowsStep(step: number, limit: number) {
    // Headroom for next, paged source materials and a corrected submission.
    return step < limit + this.accepted * 6 && step - this.lastProgress < limit
  }

  isFollowup(name: string, params?: Row) {
    return this.accepted > 0 && name === DRAMA_ANALYSIS_TOOL && params?.taskId === this.task?.id &&
      typeof params?.action === 'string' && followup.has(params.action)
  }

  preserveBatch() {
    // The next compactable range must start after any unrelated tool results.
    this.preamble = undefined
  }

  observe(params: Row, result: Row, step: number, messages: CoreMessage[]) {
    const { taskId, total, completed, revision, openAction } = result
    if (!isDramaTaskId(taskId) || !count(total) || !count(completed) || !count(revision) ||
        !total || !revision || completed >= total || result.status !== 'collecting' || result.performed === false ||
        !object(openAction) || openAction.type !== 'openDramaAssets' || openAction.taskId !== taskId) return false
    if (!this.task && (params.action === 'start' || (params.action === 'next' && params.taskId === taskId))) {
      this.task = { id: taskId, total, completed, revision }
      return false
    }
    const task = this.task
    if (!task || task.id !== taskId || task.total !== total || params.action !== 'submit' ||
        params.taskId !== taskId || params.unitId !== 'unit-' + completed || completed !== task.completed + 1 ||
        revision <= task.revision || result.error || result.recovery) return false
    task.completed = completed
    task.revision = revision
    this.lastProgress = step + 1
    this.accepted++
    // Preserve the user's request and shared rules. The caller appends the latest
    // complete call/result pair next. Subsequent units get their own live directory.
    this.preamble ??= messages.length
    messages.splice(this.preamble)
    return true
  }
}
