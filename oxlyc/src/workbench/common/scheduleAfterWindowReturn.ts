/**
 * Give the restored window a chance to present before revalidating local files.
 * The timer also covers an occluded window where animation frames are suspended.
 * User actions and explicit change notifications never use this queue.
 */
export function scheduleAfterWindowReturn(callback: () => void): () => void {
  let frame: number | undefined
  let idle: number | undefined
  let done = false
  const cancel = () => {
    done = true
    clearTimeout(timeout)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    if (idle !== undefined) window.cancelIdleCallback(idle)
  }
  const run = () => {
    if (done) return
    cancel()
    callback()
  }
  const canPaint = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
  const timeout = setTimeout(run, canPaint ? 500 : 0)
  if (canPaint) {
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(run)
        else run()
      })
    })
  }
  return cancel
}
