/** Public login/model metadata only. Settings writes can reuse the inventory the
 * user just saw; explicit refresh bypasses the cache, and concurrent reads share
 * one native process. No account credential is held here. */
export class NativeAccountProbe<T> {
  private cached?: { key: string; source: unknown; at: number; value: T };
  private pending?: { key: string; source: unknown; promise: Promise<T> };
  constructor(private usable: (value: T) => boolean, private ttlMs = 30_000) {}
  async read(key: string, source: unknown, load: () => Promise<T>, force = false, snapshot = false): Promise<T> {
    if (!force && this.cached?.key === key && this.cached.source === source
      && (snapshot || (this.usable(this.cached.value) && Date.now() - this.cached.at < this.ttlMs))) return this.cached.value;
    if (this.pending?.key === key && this.pending.source === source) return this.pending.promise;
    const promise = Promise.resolve().then(load).then(value => { this.cached = { key, source, value, at: Date.now() }; return value; });
    this.pending = { key, source, promise };
    try { return await promise; } finally { if (this.pending?.promise === promise) this.pending = undefined; }
  }
}
