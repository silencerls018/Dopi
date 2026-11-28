// Fetch/decode one visible clip at a time. A failed or abandoned player cannot block the queue.
let pending: Promise<unknown> = Promise.resolve()
export function queueAudioWaveform<T>(load: () => Promise<T>): Promise<T> {
  const next = pending.then(load)
  pending = next.catch(() => undefined)
  return next
}
