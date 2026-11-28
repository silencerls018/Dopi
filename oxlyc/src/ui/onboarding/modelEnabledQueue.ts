import { modelEnabledKey, type ModelEnabledChange } from '../../../electron/catalog/modelEnabledChanges'

type Entry = { change: ModelEnabledChange; revision: number }
/** Coalesce rapid clicks, serialize writes, and never let an old reply undo a newer choice. */
export class ModelEnabledQueue {
  private pending = new Map<string, Entry>()
  private latest = new Map<string, Entry>()
  private revision = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private active: Promise<void> | undefined
  constructor(private callbacks: {
    save: (changes: ModelEnabledChange[]) => Promise<ModelEnabledChange[]>
    changed: (overrides: Map<string, ModelEnabledChange>) => void
    saved: (changes: ModelEnabledChange[]) => void
    failed: (error: unknown) => void
  }) {}
  enqueue(changes: ModelEnabledChange[]) {
    if (!changes.length) return
    for (const change of changes) {
      const entry = { change, revision: ++this.revision }, key = modelEnabledKey(change)
      this.pending.set(key, entry); this.latest.set(key, entry)
    }
    this.emit()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.flush() }, 120)
  }
  private emit() { this.callbacks.changed(new Map([...this.latest].map(([key, entry]) => [key, entry.change]))) }
  async flush(): Promise<void> {
    clearTimeout(this.timer)
    if (this.active) { await this.active; return this.flush() }
    if (!this.pending.size) return
    const batch = this.pending; this.pending = new Map()
    this.active = (async () => {
      try { this.callbacks.saved(await this.callbacks.save([...batch.values()].map(entry => entry.change))) }
      catch (error) { this.callbacks.failed(error) }
      finally {
        for (const [key, entry] of batch) if (this.latest.get(key)?.revision === entry.revision) this.latest.delete(key)
        this.emit()
      }
    })()
    await this.active
    this.active = undefined
    if (this.pending.size) await this.flush()
  }
}
