export type StartupService = {
  name: string
  start: () => unknown | Promise<unknown>
  stop?: () => void
}

/** A background deadline must not outlive the operation or keep the app running. */
export async function waitForStartupStep(operation: Promise<unknown>, timeoutMs: number, signal: AbortSignal) {
  let release!: () => void
  const deadline = new Promise<void>(resolve => { release = resolve })
  const timer = setTimeout(release, timeoutMs)
  timer.unref()
  signal.addEventListener('abort', release, { once: true })
  if (signal.aborted) release()
  try {
    await Promise.race([operation, deadline])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', release)
  }
}

/** The canvas never awaits this queue. AI callers share its readiness promise. */
export function createDesktopServiceStartup(options: {
  stages: StartupService[][]
  onError: (name: string, error: unknown) => void
  onReady: () => void
  onTiming?: (name: string, elapsedMs: number) => void
}) {
  let releaseWindow!: () => void
  const windowReady = new Promise<void>(resolve => { releaseWindow = resolve })
  let pending: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let released = false
  let ready = false

  async function run(service: StartupService): Promise<void> {
    if (stopped) return
    const started = performance.now()
    try {
      const error = await service.start()
      if (typeof error === 'string' && error) options.onError(service.name, error)
    } catch (error) {
      options.onError(service.name, error)
    } finally {
      options.onTiming?.(service.name, performance.now() - started)
      // An async login probe may finish after before-quit already ran.
      if (stopped) service.stop?.()
    }
  }

  function ensureReady(): Promise<void> {
    pending ??= (async () => {
      await windowReady
      if (stopped) throw new Error('Desktop services are shutting down')
      if (timer) { clearTimeout(timer); timer = undefined }
      for (const stage of options.stages) {
        let next = 0
        // Avoid a burst of five native CLI probes competing with the canvas.
        await Promise.all(Array.from({ length: Math.min(2, stage.length) }, async () => {
          while (!stopped && next < stage.length) {
            await run(stage[next++])
            await new Promise<void>(resolve => setImmediate(resolve))
          }
        }))
        if (stopped) throw new Error('Desktop services are shutting down')
      }
      ready = true
      options.onReady()
    })()
    return pending
  }

  return {
    ensureReady,
    isReady: () => ready && !stopped,
    windowReady(delayMs = 750): void {
      if (released || stopped) return
      released = true
      releaseWindow()
      // A waiting AI request proceeds immediately; otherwise warm in the background.
      if (!pending) timer = setTimeout(() => {
        timer = undefined
        void ensureReady().catch(error => { if (!stopped) options.onError('background', error) })
      }, delayMs)
    },
    stop(): void {
      stopped = true
      if (timer) { clearTimeout(timer); timer = undefined }
      releaseWindow()
    },
  }
}
