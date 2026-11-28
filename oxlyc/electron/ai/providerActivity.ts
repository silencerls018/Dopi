import path from 'node:path'
import type { ProviderActivity, ProviderActivitySnapshot } from '../../hermes-embed/embed/provider-activity-types'

export const PROVIDER_ROUTE_HEADER = 'x-oxlyc-provider-route'
type Route = { home: string; session: string }
type Event = Route & { activity: ProviderActivitySnapshot | null }
const normalizeHome = (home: string) => {
  const absolute = path.resolve(home)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}
const key = (route: Route) => JSON.stringify([normalizeHome(route.home), route.session])

/** In-memory, request-owned side channel. It does not write model state/history.
 * Ending an older overlapping request cannot clear a newer request's status. */
export class ProviderActivities {
  private active = new Map<string, { route: Route; activity: ProviderActivitySnapshot }>()
  private listeners = new Set<(event: Event) => void>()
  onChange(listener: (event: Event) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  read(home: string, session: string) { return this.active.get(key({ home, session }))?.activity ?? null }
  private emit(event: Event) {
    for (const listener of this.listeners) {
      try { listener(event) }
      catch { console.warn('[provider-activity] Status subscriber unavailable') }
    }
  }
  begin(header: unknown, requestId: string) {
    let route: Route
    try {
      if (typeof header !== 'string' || header.length > 8192) return undefined
      const parsed = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))
      if (typeof parsed.home !== 'string' || !path.isAbsolute(parsed.home) || typeof parsed.session !== 'string' || !parsed.session || parsed.session.length > 512) return undefined
      route = { home: normalizeHome(parsed.home), session: parsed.session }
    } catch { return undefined }
    const routeKey = key(route), startedAt = Date.now()
    let emittedAt = 0, emittedValue = ''
    const publish = (activity: ProviderActivity) => {
      const current = this.active.get(routeKey)
      if (current?.activity.requestId !== requestId) return
      const snapshot = { ...activity, requestId, startedAt, updatedAt: Date.now() }
      this.active.set(routeKey, { route, activity: snapshot })
      const value = JSON.stringify(activity)
      // Token deltas update liveness without flooding IPC with identical labels.
      if (value !== emittedValue || snapshot.updatedAt - emittedAt >= 1000) {
        emittedAt = snapshot.updatedAt; emittedValue = value
        this.emit({ ...route, activity: snapshot })
      }
    }
    // Supersede any prior request for this exact profile and physical session.
    this.active.set(routeKey, { route, activity: { phase: 'waiting', requestId, startedAt, updatedAt: startedAt } })
    publish({ phase: 'waiting' })
    let ended = false
    return {
      update: (activity: ProviderActivity) => { if (!ended) publish(activity) },
      end: () => {
        ended = true
        if (this.active.get(routeKey)?.activity.requestId !== requestId) return
        this.active.delete(routeKey); this.emit({ ...route, activity: null })
      },
    }
  }
}
export const providerActivities = new ProviderActivities()
export const sameProviderHome = (a: string, b: string) => normalizeHome(a) === normalizeHome(b)
