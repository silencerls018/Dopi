import React from 'react'

export const canvasModelRefreshInterval = 5 * 60_000

/** Schedule from completion, so slow client probes never accumulate a backlog. */
export function useCanvasModelRefresh(active: boolean, checkedAt: number | undefined, refresh: () => void) {
  React.useEffect(() => {
    if (!active || checkedAt === undefined) return
    let timer: number | undefined
    let started = false
    const check = () => {
      window.clearTimeout(timer)
      if (started || document.visibilityState !== 'visible') return
      const delay = checkedAt + canvasModelRefreshInterval - Date.now()
      if (delay > 0) {
        timer = window.setTimeout(check, Math.min(delay, canvasModelRefreshInterval))
        return
      }
      started = true
      refresh()
    }
    check()
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [active, checkedAt, refresh])
}
