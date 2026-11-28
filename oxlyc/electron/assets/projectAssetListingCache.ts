import type { LocalAssetRecord } from './projectAssetStore';

/** Short-lived pagination snapshots, never a source of truth for a new listing. */
export function createProjectAssetListingCache<T>(options: { ttlMs?: number; maxProjects?: number; maxRecords?: number } = {}) {
  const ttlMs = options.ttlMs ?? 30_000;
  const maxProjects = options.maxProjects ?? 8;
  const maxRecords = options.maxRecords ?? 50_000;
  const snapshots = new Map<string, { records: T[]; timer: ReturnType<typeof setTimeout> }>();
  const pending = new Map<string, Promise<T[]>>();
  let recordCount = 0;
  const remove = (key: string) => {
    const entry = snapshots.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    recordCount -= entry.records.length;
    snapshots.delete(key);
  };
  return {
    invalidate(projectId: string) {
      for (const key of new Set([...snapshots.keys(), ...pending.keys()])) {
        if (key.startsWith(`${projectId}\0`)) { remove(key); pending.delete(key); }
      }
    },
    async read(projectId: string, rootPath: string, continuation: boolean, load: () => Promise<T[]>): Promise<T[]> {
      const key = `${projectId}\0${rootPath}`;
      // Prefer an in-flight first page to a snapshot from an older enumeration.
      const inFlight = pending.get(key);
      if (inFlight) return inFlight;
      const cached = snapshots.get(key);
      if (continuation && cached) return cached.records;
      const job = load();
      pending.set(key, job);
      try {
        const records = await job;
        if (pending.get(key) === job) {
          remove(key);
          const timer = setTimeout(() => remove(key), ttlMs);
          timer.unref?.();
          snapshots.set(key, { records, timer });
          recordCount += records.length;
          // Keep at most one oversized listing so even large projects can paginate.
          while (snapshots.size > maxProjects || (recordCount > maxRecords && snapshots.size > 1)) {
            remove(snapshots.keys().next().value!);
          }
        }
        return records;
      } finally {
        if (pending.get(key) === job) pending.delete(key);
      }
    },
    clear() {
      for (const key of snapshots.keys()) remove(key);
      pending.clear();
    },
  };
}

export const projectAssetListingCache = createProjectAssetListingCache<LocalAssetRecord>();
