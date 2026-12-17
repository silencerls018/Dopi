// Hold the lease through inference: the native worker opens the model only
// after FFmpeg has decoded the source. Moving the files earlier would race it.
let pending = Promise.resolve()
let count = 0
export function modelsInUse() { return count > 0 }
export function withAudioModels<T>(work: () => Promise<T>) {
  count++
  const result = pending.then(work).finally(() => { count-- })
  pending = result.then(() => {}, () => {})
  return result
}
