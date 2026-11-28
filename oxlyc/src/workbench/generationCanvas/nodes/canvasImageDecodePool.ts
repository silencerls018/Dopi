export type DecodedCanvasImage = { bitmap: ImageBitmap; naturalWidth: number; naturalHeight: number }
type Task = { id: number; url: string; width: number; credentials: RequestCredentials; priority: number; signal: AbortSignal; resolve: (image: DecodedCanvasImage) => void; reject: (error: Error) => void; cleanup: () => void }
type Slot = { worker: Worker; task?: Task; idleTimer?: ReturnType<typeof setTimeout> }
type PoolOptions = { concurrency?: number; idleMs?: number }
export function defaultCanvasImageDecodeConcurrency(): number {
  return Math.max(2, Math.min(4, (typeof navigator === 'undefined' ? 3 : navigator.hardwareConcurrency || 3) - 1))
}
export class CanvasImageDecodePool {
  private slots: Slot[] = []
  private queue: Task[] = []
  private nextId = 0
  private size: number
  private idleMs: number
  constructor({ concurrency = defaultCanvasImageDecodeConcurrency(), idleMs = 30_000 }: PoolOptions = {}) {
    this.size = Math.max(1, Math.floor(concurrency))
    this.idleMs = Math.max(0, idleMs)
  }
  /** Let in-flight work finish; the lower limit applies before starting another decode. */
  configure({ concurrency = this.size, idleMs = this.idleMs }: PoolOptions): void {
    this.size = Math.max(1, Math.floor(concurrency))
    this.idleMs = Math.max(0, idleMs)
    for (const slot of this.slots) { clearTimeout(slot.idleTimer); slot.idleTimer = undefined }
    this.drain()
  }
  private retire(slot: Slot): void {
    clearTimeout(slot.idleTimer)
    slot.worker.terminate()
    this.slots = this.slots.filter((candidate) => candidate !== slot)
  }
  private parkIdleWorkers(): void {
    for (const slot of this.slots) {
      if (slot.task) continue
      if (this.slots.length > this.size) this.retire(slot)
      else if (slot.idleTimer === undefined) slot.idleTimer = setTimeout(() => { if (!slot.task) this.retire(slot) }, this.idleMs)
    }
  }
  /** Releases the project session. The pool starts fresh when another project requests an image. */
  dispose(): void {
    const tasks = [...this.queue, ...this.slots.flatMap((slot) => slot.task ? [slot.task] : [])]
    this.queue = []
    for (const slot of this.slots) { slot.task = undefined; this.retire(slot) }
    for (const task of tasks) { task.cleanup(); task.reject(new DOMException('Aborted', 'AbortError')) }
  }
  private makeSlot(): Slot {
    const worker = new Worker(new URL('./canvasImageDecode.worker.ts', import.meta.url), { type: 'module', name: 'oxlyc-canvas-image' })
    const slot: Slot = { worker }
    worker.onmessage = (event: MessageEvent<DecodedCanvasImage & { id: number; error?: string }>) => {
      const task = slot.task
      if (!task || task.id !== event.data.id) { event.data.bitmap?.close(); return }
      slot.task = undefined
      task.cleanup()
      if (task.signal.aborted) { event.data.bitmap?.close(); task.reject(new DOMException('Aborted', 'AbortError')) }
      else if (event.data.error) task.reject(new Error(event.data.error))
      else task.resolve(event.data)
      this.drain()
    }
    worker.onerror = () => {
      const task = slot.task
      slot.task = undefined
      task?.cleanup()
      task?.reject(new Error('Image worker unavailable'))
      this.retire(slot)
      this.drain()
    }
    this.slots.push(slot)
    return slot
  }
  decode(url: string, width: number, credentials: RequestCredentials, priority: number, signal: AbortSignal): Promise<DecodedCanvasImage> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
      const task: Task = { id: ++this.nextId, url, width, credentials, priority, signal, resolve, reject, cleanup: () => signal.removeEventListener('abort', abort) }
      const abort = () => {
        const slot = this.slots.find((candidate) => candidate.task === task)
        if (slot) slot.worker.postMessage({ kind: 'cancel', id: task.id })
        else { this.queue = this.queue.filter((candidate) => candidate !== task); task.cleanup() }
        reject(new DOMException('Aborted', 'AbortError'))
      }
      signal.addEventListener('abort', abort, { once: true })
      this.queue.push(task)
      this.drain()
    })
  }
  private drain() {
    this.queue.sort((a, b) => a.priority - b.priority)
    while (this.queue.length && this.slots.filter((slot) => slot.task).length < this.size) {
      let slot = this.slots.find((candidate) => !candidate.task)
      if (!slot && this.slots.length < this.size) {
        try { slot = this.makeSlot() } catch { const task = this.queue.shift()!; task.cleanup(); task.reject(new Error('Image worker unavailable')); continue }
      }
      if (!slot) break
      clearTimeout(slot.idleTimer)
      slot.idleTimer = undefined
      const task = this.queue.shift()!
      if (task.signal.aborted) { task.cleanup(); task.reject(new DOMException('Aborted', 'AbortError')); continue }
      slot.task = task
      slot.worker.postMessage({ kind: 'decode', id: task.id, url: task.url, width: task.width, credentials: task.credentials })
    }
    this.parkIdleWorkers()
  }
  stats() { return { busy: this.slots.filter((slot) => slot.task).length, queued: this.queue.length, workers: this.slots.length } }
}
