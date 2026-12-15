const replyIntervalMs = 40

/** One per turn. The caller updates the full text synchronously, publish reads its latest value. */
export function createCanvasReplyPublisher(publish: () => void) {
  let lastPublished = -Infinity
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function clearPending() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  function publishNow() {
    clearPending()
    lastPublished = performance.now()
    publish()
  }

  function schedule() {
    if (disposed) return
    const remaining = replyIntervalMs - (performance.now() - lastPublished)
    // Timers may be delayed in a background window. Catch up on the next delta.
    if (remaining <= 0) publishNow()
    else timer ??= setTimeout(flush, Math.ceil(remaining))
  }

  function flush() {
    if (timer !== undefined) publishNow()
  }

  function dispose() {
    disposed = true
    clearPending()
  }

  return { schedule, flush, dispose }
}
