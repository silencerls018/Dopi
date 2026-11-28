export type CanvasReadiness = { phase: 'nodes' | 'previews'; progress: number; completed: number; total: number; partial: boolean }

/** Observe the rendered first viewport, including deferred queue placeholders.
 * Does not fetch media, change the viewport, or subscribe after opening finishes. */
export function observeCanvasReadiness(
  root: HTMLElement,
  onProgress: (value: CanvasReadiness) => void,
  onReady: (partial: boolean) => void,
  timeoutMs = 15_000,
): () => void {
  let stopped = false, timer = 0, paint1 = 0, paint2 = 0, quietSince = 0
  const started = performance.now()
  const decoded = new WeakMap<HTMLImageElement, { src: string; done: boolean }>()
  const stop = () => { stopped = true; clearTimeout(timer); cancelAnimationFrame(paint1); cancelAnimationFrame(paint2) }
  const finish = (partial: boolean) => {
    // Let React's image/placeholder updates and the decoded media reach a paint.
    paint1 = requestAnimationFrame(() => { paint2 = requestAnimationFrame(() => { if (!stopped) { stop(); onReady(partial) } }) })
  }
  const scan = () => {
    if (stopped) return
    const section = root.querySelector<HTMLElement>('.generation-canvas-v2')
    const stage = root.querySelector<HTMLElement>('.generation-canvas-v2__stage')
    if (root.querySelector('[data-chunk-boundary]')) { finish(true); return }
    const nodes = stage?.querySelectorAll<HTMLElement>('[data-node-id]')
    const expected = Number(section?.dataset.nodeRenderCount ?? Infinity)
    const layoutReady = section?.dataset.viewportReady === 'true' && nodes && nodes.length >= expected
    let total = 0, completed = 0, partial = false
    if (layoutReady && stage && stage.clientWidth > 0 && stage.clientHeight > 0) {
      const bounds = stage.getBoundingClientRect()
      for (const node of nodes) {
        let pending = false, hasMedia = false
        for (const media of node.querySelectorAll<HTMLElement>('img,video,.generation-canvas-v2-node__media-loading')) {
          const rect = media.getBoundingClientRect()
          if (!rect.width || !rect.height || rect.right <= bounds.left || rect.left >= bounds.right || rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue
          hasMedia = true
          if (media instanceof HTMLImageElement) {
            if (!media.complete) { pending = true; continue }
            if (!media.naturalWidth) { partial = true; continue }
            const src = media.currentSrc || media.src
            let entry = decoded.get(media)
            if (!entry || entry.src !== src) {
              entry = { src, done: false }
              decoded.set(media, entry)
              const current = entry
              void media.decode().catch(() => {}).then(() => { current.done = true })
            }
            if (!entry.done) pending = true
          } else if (media instanceof HTMLVideoElement) {
            if (media.error) partial = true
            else if (media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) pending = true
          } else pending = true
        }
        if (hasMedia) { total++; if (!pending) completed++ }
      }
      onProgress({ phase: 'previews', progress: total ? 55 + 40 * completed / total : 95, total, completed, partial })
      if (completed === total) {
        if (!quietSince) quietSince = performance.now()
        if (performance.now() - quietSince >= 160) { finish(partial); return }
      } else quietSince = 0
    } else {
      quietSince = 0
      onProgress({ phase: 'nodes', progress: 25, completed: 0, total: 0, partial: false })
    }
    if (performance.now() - started >= timeoutMs) { finish(true); return }
    timer = window.setTimeout(scan, 80)
  }
  scan()
  return stop
}
