/** Shared declaration-only transport contract, used by Electron and Hermes UI. */
export type ProviderActivity = {
  phase: 'waiting' | 'queued' | 'retrying' | 'reasoning' | 'preparing-tool' | 'compacting' | 'responding'
  queueId?: string
  queueCount?: number
  queueElapsedMs?: number
  queueMaxWaitMs?: number
  attempt?: number
  maxRetries?: number
  retryDelayMs?: number
}

export type ProviderActivitySnapshot = ProviderActivity & {
  requestId: string
  startedAt: number
  updatedAt: number
}

export type ProviderObserver = {
  onReasoning?: (text: string) => void
  onActivity?: (activity: ProviderActivity) => void
}
