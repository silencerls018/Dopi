import { uiText } from '../i18n/uiText';

/** Public login/model metadata only. Settings writes can reuse the inventory the
 * user just saw; explicit refresh bypasses the cache, and concurrent reads share
 * one native process. No account credential is held here. */
export class NativeAccountProbe<T> {
  private cached?: { key: string; source: unknown; at: number; value: T };
  private pending?: { key: string; source: unknown; promise: Promise<T> };
  private revision = 0;
  constructor(private usable: (value: T) => boolean, private ttlMs = 30_000) {}
  invalidate(): void {
    this.revision++;
    this.cached = undefined;
    this.pending = undefined;
  }
  /** Also guard follow-up requests that depend on a successful login probe. */
  guard(): () => void {
    const revision = this.revision;
    return () => {
      if (this.revision !== revision) throw new Error(uiText('canvasAccountChanged'));
    };
  }
  async read(key: string, source: unknown, load: () => Promise<T>, force = false, snapshot = false): Promise<T> {
    if (!force && this.cached?.key === key && this.cached.source === source
      && (snapshot || (this.usable(this.cached.value) && Date.now() - this.cached.at < this.ttlMs))) return this.cached.value;
    if (this.pending?.key === key && this.pending.source === source) return this.pending.promise;
    const assertCurrent = this.guard();
    const promise = Promise.resolve().then(async () => {
      assertCurrent();
      const value = await load();
      assertCurrent();
      if (this.pending?.promise === promise) this.cached = { key, source, value, at: Date.now() };
      return value;
    });
    this.pending = { key, source, promise };
    try { return await promise; } finally { if (this.pending?.promise === promise) this.pending = undefined; }
  }
}
