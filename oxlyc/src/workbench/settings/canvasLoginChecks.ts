import type { CanvasLogoutClient } from '../../../electron/shared/canvasClientSetup'

// Only CLI sign-ins are followed. Desktop clients can open windows when probed.
// A check returns false to request a retry, true when verified, and nothing
// when that view is not using this agent or no further check is appropriate.
type Reason = 'login' | 'retry' | 'manual'
type Check = (client: CanvasLogoutClient, reason: Reason) => Promise<boolean | void> | void
const listeners = new Set<Check>()
const active = new Map<CanvasLogoutClient, { stop: () => void; run: () => void }>()
const revisions = new Map<CanvasLogoutClient, number>()
const delays = [1_500, 4_000, 10_000, 20_000, 40_000]

export function onCanvasLoginCheck(check: Check) {
  listeners.add(check)
  return () => {
    listeners.delete(check)
    if (!listeners.size) {
      for (const session of active.values()) session.stop()
      revisions.clear()
    }
  }
}

async function checkViews(client: CanvasLogoutClient, reason: Reason) {
  const results = await Promise.allSettled([...listeners].map(async listener => listener(client, reason)))
  return results.some(result => result.status === 'fulfilled' && result.value === false)
}

/** A manual check should also update any other open view of this account. */
export function verifyCanvasLogin(client: CanvasLogoutClient) {
  const session = active.get(client)
  if (session) session.run()
  else void checkViews(client, 'manual')
}

export function cancelCanvasLoginCheck(client: CanvasLogoutClient) {
  active.get(client)?.stop()
}

/** Opening a CLI terminal can finish before the browser has returned credentials.
 * Follow that one login across settings and chat, with no overlapping checks. */
export function followCanvasLogin(client: CanvasLogoutClient, revision?: number) {
  if (!listeners.size) return
  if (revision !== undefined) {
    if ((revisions.get(client) ?? -1) >= revision) return
    revisions.set(client, revision)
  }
  cancelCanvasLoginCheck(client)
  let stopped = false, pending = false, attempt = 0
  let timer: number | undefined
  const stop = () => {
    if (stopped) return
    stopped = true
    active.delete(client)
    window.clearTimeout(timer)
    window.clearTimeout(deadline)
    window.removeEventListener('focus', returned)
    document.removeEventListener('visibilitychange', returned)
  }
  const run = async () => {
    if (stopped || pending) return
    window.clearTimeout(timer)
    pending = true
    const retry = await checkViews(client, attempt === 0 ? 'login' : 'retry')
    pending = false
    if (stopped) return
    if (!retry || attempt >= delays.length) return stop()
    timer = window.setTimeout(() => {
      if (document.visibilityState !== 'hidden' && document.hasFocus()) void run()
    }, delays[attempt++])
  }
  const returned = () => {
    if (!pending && document.visibilityState !== 'hidden') {
      window.clearTimeout(timer)
      timer = window.setTimeout(run, 350)
    }
  }
  const deadline = window.setTimeout(stop, 3 * 60_000)
  active.set(client, { run, stop })
  window.addEventListener('focus', returned)
  document.addEventListener('visibilitychange', returned)
  void run()
}
