import { isPreviewUnavailable, type PreviewCacheBridge, type PreviewRequest, type PreviewResponse, type PreviewResult } from '../../electron/media/previewCacheContract'
import { canvasInteractionBusy } from '../workbench/generationCanvas/components/canvasInteractionQuiet'
import { localAssetSource } from './oxlycLocalAssetUrl'

type Entry = {
  key: string; request: PreviewRequest; users: number
  phase: 'queued' | 'lookup' | 'waiting' | 'generating' | 'done'
  invalidated: boolean; url: string | null; checkedAt: number
  preview?: PreviewResult
  sourceUnavailable?: boolean
  promise: Promise<string | null>; resolve: (url: string | null) => void
}
const keyFor = (projectId: string, url: string, kind: PreviewRequest['kind'], profile: PreviewRequest['profile']) => JSON.stringify([projectId, url, kind, profile])

/** Keep a bounded LRU of idle URL records; mounted images own their decoded pixels.
 * Disk hits bypass generation throttling. Only cache misses wait for interaction idle. */
export function createAssetThumbnailLoader(getApi: () => PreviewCacheBridge | undefined, isBusy = canvasInteractionBusy,
  { maxIdleEntries = 256, revalidateAfterMs = 30_000 } = {}) {
  const entries = new Map<string, Entry>()
  const checks: Entry[] = [], jobs: Entry[] = []
  const listeners = new Map<string, Set<() => void>>()
  const versions = new Map<string, number>()
  let checking = false, checkScheduled = false, generating = false
  let wake: ReturnType<typeof setTimeout> | undefined
  const prune = () => {
    const idle = [...entries.values()].filter(entry => !entry.users && entry.phase === 'done')
    for (const entry of idle.slice(0, Math.max(0, idle.length - maxIdleEntries))) entries.delete(entry.key)
  }
  const finish = (entry: Entry, result?: PreviewResponse | null) => {
    entry.phase = 'done'
    entry.checkedAt = Date.now()
    entry.preview = !entry.invalidated && result && !isPreviewUnavailable(result) ? result : undefined
    entry.sourceUnavailable = !entry.invalidated && isPreviewUnavailable(result)
    entry.url = entry.preview?.url || null
    entry.resolve(entry.url)
    if (!entry.users && !entry.url && !entry.sourceUnavailable && entries.get(entry.key) === entry) entries.delete(entry.key)
    prune()
  }
  const scheduleJobs = () => {
    if (!generating && !wake && jobs.length) wake = setTimeout(() => { wake = undefined; void generate() }, 120)
  }
  const generate = async () => {
    if (isBusy()) { scheduleJobs(); return }
    generating = true
    try {
      while (jobs.length) {
        if (isBusy()) break
        const entry = jobs.shift()!
        if (entry.invalidated || !entry.users || entry.phase === 'done') { finish(entry, null); continue }
        entry.phase = 'generating'
        try {
          finish(entry, await getApi()?.generate(entry.request))
        }
        catch { finish(entry, null) }
      }
    } finally { generating = false; scheduleJobs() }
  }
  const scheduleChecks = () => {
    if (checking || checkScheduled || !checks.length) return
    checkScheduled = true
    queueMicrotask(() => { checkScheduled = false; void lookup() })
  }
  const lookup = async () => {
    checking = true
    const batch = checks.splice(0, 32).filter(entry => entry.users && !entry.invalidated && entry.phase === 'queued')
    batch.forEach(entry => { entry.phase = 'lookup' })
    try {
      const cached = batch.length ? await getApi()?.lookup(batch.map(entry => entry.request)) || [] : []
      batch.forEach((entry, index) => {
        if (entry.invalidated) finish(entry, null)
        else if (cached[index] !== null) finish(entry, cached[index])
        else if (!entry.users) finish(entry, null)
        else { entry.phase = 'waiting'; jobs.push(entry) }
      })
    } catch { batch.forEach(entry => finish(entry, null)) }
    finally { checking = false; scheduleChecks(); scheduleJobs() }
  }
  const invalidateMatching = (matches: (entry: Entry) => boolean) => {
    for (const entry of entries.values()) if (matches(entry)) {
      entry.invalidated = true
      entries.delete(entry.key)
      if (entry.phase !== 'generating' && entry.phase !== 'lookup') finish(entry, null)
    }
  }
  return {
    subscribe(projectId: string, listener: () => void) {
      const group = listeners.get(projectId) || new Set<() => void>()
      listeners.set(projectId, group); group.add(listener)
      return () => { group.delete(listener); if (!group.size) listeners.delete(projectId) }
    },
    version: (projectId: string) => versions.get(projectId) || 0,
    invalidateProject(projectId?: string) {
      const affected = new Set([...listeners.keys(), ...[...entries.values()].map(entry => entry.request.projectId)])
      invalidateMatching(entry => !projectId || entry.request.projectId === projectId)
      for (const id of affected) if (!projectId || id === projectId) {
        versions.set(id, (versions.get(id) || 0) + 1)
        listeners.get(id)?.forEach(listener => listener())
      }
    },
    invalidate(url: string) { invalidateMatching(entry => entry.request.url === url) },
    // A project update may already have started a fresh request. Do not
    // cancel it or evict a working thumbnail when re-binding the same image.
    invalidateUnavailable(url: string) {
      const source = localAssetSource(url)
      invalidateMatching(entry => !!entry.sourceUnavailable && localAssetSource(entry.request.url) === source)
    },
    peek(projectId: string, url: string, kind: PreviewRequest['kind'] = 'image', profile: PreviewRequest['profile'] = 'thumbnail') {
      return entries.get(keyFor(projectId, url, kind, profile))?.url || undefined
    },
    peekResult(projectId: string, url: string, kind: PreviewRequest['kind'] = 'image', profile: PreviewRequest['profile'] = 'thumbnail') {
      return entries.get(keyFor(projectId, url, kind, profile))?.preview
    },
    acquire(projectId: string, url: string, kind: PreviewRequest['kind'] = 'image', profile: PreviewRequest['profile'] = 'thumbnail') {
      const key = keyFor(projectId, url, kind, profile)
      let entry = entries.get(key)
      // Remember unavailable sources across rapid remounts. File changes and
      // explicit recovery invalidate them immediately, otherwise retry on a later visit.
      const ttl = entry?.sourceUnavailable ? Math.min(5000, revalidateAfterMs) : revalidateAfterMs
      if (entry?.phase === 'done' && Date.now() - entry.checkedAt >= ttl) { entries.delete(key); entry = undefined }
      if (!entry) {
        let resolve!: Entry['resolve']
        const promise = new Promise<string | null>(done => { resolve = done })
        entry = { key, request: { projectId, url, kind, profile }, users: 0, phase: 'queued', invalidated: false, url: null, checkedAt: 0, promise, resolve }
        checks.push(entry)
      }
      const current = entry
      entries.delete(key); entries.set(key, current) // Most recently used goes last.
      current.users += 1
      scheduleChecks()
      let released = false
      return {
        promise: current.promise,
        sourceUnavailable: () => current.sourceUnavailable === true,
        release() {
          if (released) return
          released = true; current.users -= 1
          if (!current.users) {
            if (current.phase === 'queued' || current.phase === 'waiting') {
              for (const queue of [checks, jobs]) { const index = queue.indexOf(current); if (index >= 0) queue.splice(index, 1) }
              finish(current, null)
            }
            if (current.phase === 'done' && !current.url && !current.sourceUnavailable && entries.get(key) === current) entries.delete(key)
            prune()
          }
        },
      }
    },
  }
}
