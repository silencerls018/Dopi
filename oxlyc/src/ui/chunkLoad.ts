const AUTO_RETRIES = 2
const RETRY_BASE_DELAY_MS = 300

export function importWithRetry<T>(
  factory: () => Promise<T>,
  retries = AUTO_RETRIES,
  baseDelayMs = RETRY_BASE_DELAY_MS,
): Promise<T> {
  const attempt = (remaining: number, delayMs: number): Promise<T> =>
    factory().catch((error: unknown) => {
      if (remaining <= 0) throw error
      return new Promise((resolve) => setTimeout(resolve, delayMs)).then(() => attempt(remaining - 1, delayMs * 2))
    })
  return attempt(retries, baseDelayMs)
}

export function isChunkLoadNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '')
  return (
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /Loading chunk \S+ failed/i.test(message) ||
    /ERR_NETWORK_CHANGED/i.test(message)
  )
}
