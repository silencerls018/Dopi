import { CanvasImageDecodePool, defaultCanvasImageDecodeConcurrency, type DecodedCanvasImage } from './canvasImageDecodePool'

export function canvasImageWidthTier(displayWidth: number, zoom: number, dpr: number): number {
  const width = Math.max(1, displayWidth || 320) * Math.max(0.125, zoom || 1) * Math.max(1, Math.min(2, dpr || 1))
  return [64, 128, 256, 512, 1024, 2048].find((tier) => tier >= width) ?? 2048
}
type Entry = DecodedCanvasImage & { url: string; width: number; credentials: RequestCredentials; refs: number; usedAt: number; bytes: number; expiry?: ReturnType<typeof setTimeout> }
type Pending = { promise: Promise<void>; controller: AbortController; consumers: number; reservation?: CanvasImageHandle }
export type CanvasImageHandle = DecodedCanvasImage & { release: () => void }
type Decoder = (url: string, width: number, credentials: RequestCredentials, priority: number, signal: AbortSignal) => Promise<DecodedCanvasImage>
export class CanvasImageBitmapCache {
  private entries = new Map<string, Entry>()
  private byUrl = new Map<string, Map<string, Entry>>()
  private retired = new Set<Entry>()
  private pending = new Map<string, Pending>()
  private bytes = 0
  private clock = 0
  private epoch = 0
  constructor(private decode: Decoder, private byteBudget = 128 * 1024 * 1024) {}
  generation(): number { return this.epoch }
  /** Soft budget: borrowed bitmaps stay valid until their last consumer releases them. */
  setByteBudget(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('Invalid canvas bitmap budget')
    this.byteBudget = bytes
    this.trim()
  }
  /** Invalidate a closed project's requests and release its bitmaps as consumers unmount. */
  clear(): void {
    this.epoch++
    for (const task of this.pending.values()) task.controller.abort()
    this.pending.clear()
    for (const [key, entry] of this.entries) {
      clearTimeout(entry.expiry)
      if (entry.refs > 0) this.retired.add(entry)
      else this.drop(key, entry)
    }
    this.entries.clear()
    this.byUrl.clear()
  }
  hasCached(url: string, credentials: RequestCredentials = 'same-origin'): boolean {
    const tiers = this.byUrl.get(url)
    if (tiers) for (const entry of tiers.values()) if (entry.credentials === credentials) return true
    return false
  }
  /** Borrow synchronously so a returning node can paint before its first frame.
   * A smaller cached preview can cover the wait for a sharper decode. */
  acquireCached(url: string, width: number, credentials: RequestCredentials = 'same-origin', allowSmaller = false): CanvasImageHandle | null {
    const tiers = this.byUrl.get(url)
    if (!tiers) return null
    const key = JSON.stringify([url, width, credentials])
    const cached = tiers.get(key)
    if (cached) return this.handle(key, cached)
    // A decoded larger tier also covers a smaller viewport. Borrow it rather
    // than reading and decoding the same source again on every zoom-out.
    let reusable: [string, Entry] | undefined
    for (const candidate of tiers) {
      const entry = candidate[1]
      if (entry.credentials !== credentials) continue
      if (entry.width < width && entry.bitmap.width < entry.naturalWidth) continue
      if (!reusable || entry.width < reusable[1].width) reusable = candidate
    }
    if (!reusable && allowSmaller) for (const candidate of tiers) {
      const entry = candidate[1]
      if (entry.credentials === credentials && (!reusable || entry.width > reusable[1].width)) reusable = candidate
    }
    return reusable ? this.handle(...reusable) : null
  }
  /** Takes ownership of a decoded poster under the same bitmap memory budget. */
  remember(url: string, width: number, image: DecodedCanvasImage, credentials: RequestCredentials = 'same-origin', generation = this.epoch): void {
    if (generation !== this.epoch) { image.bitmap.close(); return }
    const key = JSON.stringify([url, width, credentials])
    if (this.entries.has(key)) { image.bitmap.close(); return }
    const entry = { ...image, url, width, credentials, refs: 0, usedAt: ++this.clock, bytes: image.bitmap.width * image.bitmap.height * 4 }
    this.entries.set(key, entry)
    let tiers = this.byUrl.get(url)
    if (!tiers) { tiers = new Map(); this.byUrl.set(url, tiers) }
    tiers.set(key, entry)
    this.bytes += entry.bytes
    this.trim(key)
    this.expireWhenIdle(key, entry)
  }
  async acquire(url: string, width: number, signal: AbortSignal, priority = 100, credentials: RequestCredentials = 'same-origin'): Promise<CanvasImageHandle> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const epoch = this.epoch
    const cached = this.acquireCached(url, width, credentials)
    if (cached) return cached
    const key = JSON.stringify([url, width, credentials])
    let task = this.pending.get(key)
    if (!task) {
      const controller = new AbortController()
      task = { controller, consumers: 0, promise: Promise.resolve() }
      const ownTask = task
      task.promise = this.decode(url, width, credentials, priority, controller.signal).then((image) => {
        if (controller.signal.aborted || epoch !== this.epoch) { image.bitmap.close(); throw new DOMException('Aborted', 'AbortError') }
        this.remember(url, width, image, credentials)
        // Another completion can trim the cache before the consumers' promise
        // callbacks run. Keep one reservation until all have borrowed or left.
        ownTask.reservation = this.handle(key, this.entries.get(key)!)
      }).finally(() => { if (this.pending.get(key) === ownTask) this.pending.delete(key) })
      this.pending.set(key, task)
    }
    const waiting = task
    waiting.consumers++
    return new Promise((resolve, reject) => {
      let finished = false
      const complete = () => {
        if (finished) return false
        finished = true
        signal.removeEventListener('abort', abort)
        waiting.controller.signal.removeEventListener('abort', abort)
        if (--waiting.consumers === 0) {
          waiting.reservation?.release()
          if (this.pending.get(key) === waiting) { this.pending.delete(key); waiting.controller.abort() }
        }
        return true
      }
      const abort = () => { if (complete()) reject(new DOMException('Aborted', 'AbortError')) }
      signal.addEventListener('abort', abort, { once: true })
      waiting.controller.signal.addEventListener('abort', abort, { once: true })
      waiting.promise.then(() => {
        if (finished) return
        if (epoch !== this.epoch) { abort(); return }
        const handle = this.handle(key, this.entries.get(key)!)
        complete()
        resolve(handle)
      }, (error: Error) => { if (complete()) reject(error) })
    })
  }
  private handle(key: string, entry: Entry): CanvasImageHandle {
    clearTimeout(entry.expiry)
    entry.expiry = undefined
    entry.refs++
    entry.usedAt = ++this.clock
    let released = false
    return { bitmap: entry.bitmap, naturalWidth: entry.naturalWidth, naturalHeight: entry.naturalHeight, release: () => {
      if (released) return
      released = true
      entry.refs--
      entry.usedAt = ++this.clock
      if (this.retired.has(entry)) { if (entry.refs === 0) this.drop(key, entry); return }
      this.trim()
      // Once the last card leaves, give a quick return a warm cache, then release it.
      if (entry.refs === 0 && this.entries.get(key) === entry) this.expireWhenIdle(key, entry)
    } }
  }
  private expireWhenIdle(key: string, entry: Entry): void {
    clearTimeout(entry.expiry)
    entry.expiry = setTimeout(() => {
      if (entry.refs === 0 && this.entries.get(key) === entry) this.drop(key, entry)
    }, 30_000)
  }
  private drop(key: string, entry: Entry) {
    if (this.entries.get(key) === entry) {
      this.entries.delete(key)
      const tiers = this.byUrl.get(entry.url)
      tiers?.delete(key)
      if (tiers?.size === 0) this.byUrl.delete(entry.url)
    }
    this.retired.delete(entry)
    clearTimeout(entry.expiry)
    this.bytes -= entry.bytes
    entry.bitmap.close()
  }
  private trim(protectedKey?: string) {
    if (this.bytes <= this.byteBudget && this.entries.size <= 256) return
    const idle = [...this.entries].filter(([key, entry]) => key !== protectedKey && entry.refs === 0).sort((a, b) => a[1].usedAt - b[1].usedAt)
    for (const [key, entry] of idle) {
      if (this.bytes <= this.byteBudget && this.entries.size <= 256) break
      this.drop(key, entry)
    }
  }
  stats() { return { bytes: this.bytes, budget: this.byteBudget, entries: this.entries.size + this.retired.size, pinned: [...this.entries.values(), ...this.retired].filter((entry) => entry.refs > 0).length, inflight: this.pending.size } }
}
const pool = new CanvasImageDecodePool()
export const canvasImageBitmapCache = new CanvasImageBitmapCache((...args) => pool.decode(...args))

export function setCanvasMediaPerformanceMode(enabled: boolean): void {
  pool.configure({ concurrency: enabled ? 1 : defaultCanvasImageDecodeConcurrency() })
  canvasImageBitmapCache.setByteBudget((enabled ? 64 : 128) * 1024 * 1024)
}

export function releaseCanvasMediaResources(): void {
  canvasImageBitmapCache.clear()
  pool.dispose()
}
