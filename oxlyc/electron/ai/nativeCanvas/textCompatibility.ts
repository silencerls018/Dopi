import { readNativeTextCompatibility, writeNativeTextCompatibility, type NativeTextCompatibility } from '../../settings/nativeTextCompatibility'
import { safeCodexError } from '../codexAgent/rpcClient'

type Dependencies = {
  read?: typeof readNativeTextCompatibility
  write?: typeof writeNativeTextCompatibility
  start?: () => Promise<string[]>
  stop?: () => Promise<void>
  notify?: (state: NativeTextCompatibility) => void
}
/** Serialize mode transitions; disable is persisted before stopping listeners, preventing new starts. */
export function createTextCompatibilityController(deps: Dependencies = {}) {
  const read = deps.read || readNativeTextCompatibility
  let pending: Promise<unknown> = Promise.resolve()
  return {
    read,
    set(enabled: unknown): Promise<NativeTextCompatibility> {
      if (typeof enabled !== 'boolean') return Promise.reject(new Error('兼容接入开关无效'))
      const change = async () => {
        const state = (deps.write || writeNativeTextCompatibility)(enabled)
        let warnings: string[] = []
        try {
          if (enabled) warnings = await (deps.start || (async () => (await import('../nativeTextBridgeLifecycle')).startEnabledNativeTextBridges()))()
          else await (deps.stop || (async () => (await import('../nativeTextBridgeLifecycle')).stopNativeTextBridges()))()
        } catch (error) { warnings = [safeCodexError(error).message.replace(/^Codex：/, '')] }
        warnings = warnings.map(warning => safeCodexError(new Error(warning)).message.replace(/^Codex：/, ''))
        const result = { ...state, ...(warnings.length ? { warnings } : {}) }
        deps.notify?.(result)
        return result
      }
      const next = pending.then(change, change)
      pending = next.catch(() => undefined)
      return next
    },
  }
}
