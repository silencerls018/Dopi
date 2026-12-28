import { TtlLruCache } from "../tasks/taskCache";

/** Frame URLs live for this session. Never evict running jobs or delete user files. */
export class ExtractionCache<T> {
  private readonly ready: TtlLruCache<T>;
  private readonly pending = new Map<string, Promise<T>>();

  constructor(private readonly exists: (result: T, projectId: string) => boolean, maxEntries = 512) {
    this.ready = new TtlLruCache({ maxEntries, ttlMs: Number.POSITIVE_INFINITY });
  }

  get(projectId: string, source: string, force: boolean | undefined, extract: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([projectId, source]);
    if (force) this.ready.delete(key);
    else {
      const running = this.pending.get(key);
      if (running) return running;
    }

    // Register before checking disk so a burst of requests also shares that lookup.
    const job = Promise.resolve().then(async () => {
      const cached = this.ready.get(key);
      if (cached !== undefined && this.exists(cached, projectId)) return cached;
      const result = await extract();
      // A forced rerun owns the cache even if a superseded operation settles later.
      if (this.pending.get(key) === job) this.ready.set(key, result);
      return result;
    }).finally(() => {
      if (this.pending.get(key) === job) this.pending.delete(key);
    });
    this.pending.set(key, job);
    return job;
  }
}
