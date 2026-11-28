/** Bound decode-completion work on the renderer. Deduplicate resize/zoom/load
 * requests for a card and leave time for pointer input between small batches. */
export function createCanvasImagePresentationQueue(requestFrame: (callback: () => void) => number, now: () => number) {
  const jobs = new Set<() => void>()
  let scheduled = false
  const drain = () => {
    scheduled = false
    const started = now()
    let count = 0
    for (const job of jobs) {
      jobs.delete(job)
      job()
      if (++count >= 4 || now() - started >= 3) break
    }
    if (jobs.size) schedule()
  }
  const schedule = () => { if (!scheduled) { scheduled = true; requestFrame(drain) } }
  return {
    add(job: () => void) { jobs.add(job); schedule() },
    remove(job: () => void) { jobs.delete(job) },
  }
}

export const canvasImagePresentation = createCanvasImagePresentationQueue(callback => requestAnimationFrame(callback), () => performance.now())
