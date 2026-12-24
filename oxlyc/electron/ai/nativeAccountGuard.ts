import type { NativeCanvasAgent } from '../shared/nativeCanvas'
import { uiText } from '../i18n/uiText'

// The guard is also the cache key. Invalidating one client disconnects older
// reads in canvas, music and media without probing any of the other accounts.
const guards = new Map<NativeCanvasAgent, () => void>()

export function nativeAccountGuard(agent: NativeCanvasAgent) {
  const current = guards.get(agent)
  if (current) return current
  const check = () => {
    if (guards.get(agent) !== check) throw new Error(uiText('canvasAccountChanged'))
  }
  guards.set(agent, check)
  return check
}

export function invalidateNativeAccount(agent: NativeCanvasAgent) {
  guards.delete(agent)
}
