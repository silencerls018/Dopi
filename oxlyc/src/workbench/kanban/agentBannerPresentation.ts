/** Keep large counts compact; exact counts belong in the tooltip and details. */
export function formatTokens(value = 0): string {
  const tokens = Number.isFinite(value) ? Math.max(0, value) : 0
  if (tokens > 0 && tokens < 100) return '<0.1K'
  if (tokens >= 999_950_000) return `${(tokens / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`
  if (tokens >= 999_950) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  return `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}K`
}

export type BannerVisualState = 'offline' | 'error' | 'otherProject' | 'working' | 'a2a' | 'responded' | 'done' | 'idle'
export function visualState(item: {
  connectivity?: string; projectScope?: string; status: string; activity?: string; outcome?: string; diagnostic?: { phase: string }
}): BannerVisualState {
  if (item.connectivity === 'offline') return 'offline'
  if (item.diagnostic?.phase === 'error') return 'error'
  if (item.projectScope === 'other' && (item.status === 'working' || item.activity === 'a2a')) return 'otherProject'
  if (item.status === 'working') return 'working'
  if (item.activity === 'a2a') return 'a2a'
  if (item.status === 'blocked' || item.outcome === 'error' || item.diagnostic?.phase === 'error') return 'error'
  if (item.outcome === 'responded') return 'responded'
  if (item.status === 'done' || item.outcome === 'done') return 'done'
  return 'idle'
}
export function isAnimatedWork(state: BannerVisualState): boolean {
  return state === 'working' || state === 'a2a' || state === 'otherProject'
}
