import type { ProviderActivity } from '../../../hermes-embed/embed/provider-activity-types'

const nonnegative = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

/** Only official SDK model-queue events mean provider capacity queueing.
 * command_lifecycle.queued is the local command queue and must not appear here. */
export function qoderActivity(frame: Record<string, unknown>): ProviderActivity | null {
  if (frame.type !== 'system') return null
  if (frame.subtype === 'model_queue_status' && (frame.status === 'queued' || frame.status === 'ready')) {
    if (frame.status === 'ready') return { phase: 'waiting' }
    return { phase: 'queued',
      queueId: typeof frame.request_set_id === 'string' ? frame.request_set_id.slice(0, 200) : undefined,
      queueCount: nonnegative(frame.queue_count),
      queueElapsedMs: nonnegative(frame.queue_wait_elapsed_ms),
      queueMaxWaitMs: nonnegative(frame.queue_max_wait_ms) }
  }
  if (frame.subtype === 'api_retry') return { phase: 'retrying',
    attempt: nonnegative(frame.attempt), maxRetries: nonnegative(frame.max_retries), retryDelayMs: nonnegative(frame.retry_delay_ms) }
  if (frame.subtype === 'status' && frame.status === 'compacting') return { phase: 'compacting' }
  if (frame.subtype === 'status' && frame.status === null) return { phase: 'waiting' }
  return null
}
