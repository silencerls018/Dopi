/** Shared snapshots survive picker unmounts and coalesce concurrent readers. */
export function createAsyncResourceCache<T>(empty: T, maxAgeMs = 60_000) {
  type Snapshot = { data: T; loading: boolean; error: string | null }
  type Entry = { snapshot: Snapshot; loadedAt: number; pending?: Promise<void>; queued?: Promise<void>; listeners: Set<() => void> }
  const entries = new Map<string, Entry>()
  function entry(key: string): Entry {
    let value = entries.get(key)
    if (!value) {
      value = { snapshot: { data: empty, loading: false, error: null }, loadedAt: 0, listeners: new Set() }
      // Bound retained project scans; active consumers and in-flight work stay resident.
      if (entries.size >= 16) {
        const unused = [...entries].find(([, candidate]) => !candidate.pending && candidate.listeners.size === 0)
        if (unused) entries.delete(unused[0])
      }
      entries.set(key, value)
    }
    return value
  }
  const publish = (value: Entry, snapshot: Snapshot) => {
    value.snapshot = snapshot
    value.listeners.forEach(listener => listener())
  }
  const api = {
    read: (key: string) => entry(key).snapshot,
    subscribe(key: string, listener: () => void) {
      const value = entry(key)
      value.listeners.add(listener)
      return () => { value.listeners.delete(listener) }
    },
    async load(key: string, loader: (publishData: (data: T) => void) => Promise<T>, force = false): Promise<void> {
      const value = entry(key)
      if (value.pending) {
        // An upload during a scan must cause a fresh read after that scan finishes.
        if (force) {
          value.queued ??= value.pending.then(() => {
            value.queued = undefined
            return api.load(key, loader, true)
          })
          return value.queued
        }
        return value.pending
      }
      if (!force && value.loadedAt && Date.now() - value.loadedAt < maxAgeMs) return
      publish(value, { ...value.snapshot, loading: true, error: null })
      value.pending = Promise.resolve().then(() => loader(data => publish(value, { data, loading: true, error: null })))
        .then(data => {
          value.loadedAt = Date.now()
          publish(value, { data, loading: false, error: null })
        }).catch(error => {
          publish(value, { ...value.snapshot, loading: false, error: String(error) })
        }).finally(() => { value.pending = undefined })
      return value.pending
    },
  }
  return api
}
