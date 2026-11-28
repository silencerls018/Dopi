export const isImageTask = (kind: unknown) => kind === 'text_to_image' || kind === 'image_edit'
export const IMAGE_RECEIPT_PREFIX = 'canvas-image:'
export const canvasImageReceiptId = (runId: string) => IMAGE_RECEIPT_PREFIX + runId

/** A lookup can fail while the provider is still processing the accepted task. */
export function isTaskQueryFailure(result: { status: string; raw: unknown }): boolean {
  const code = (result.raw as { code?: unknown } | null)?.code
  return result.status === 'failed' && (code === 'task_query_failed' || code === 'task_tracking_lost' || code === 'task_unknown')
}

export const taskQueryFailureDetail = (response: unknown) => ({ code: 'task_query_failed', response })

/** The submission may have reached the provider before its HTTP response was lost. */
export function imageSubmissionOutcomeUnknown(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /timeout|timed out|超时|failed to fetch|fetch failed|network.?error|socket hang up|ECONNRESET|\b50[24]\b/i.test(message)
}
