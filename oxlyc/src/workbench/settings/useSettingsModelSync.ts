import React from 'react'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'

type Result = { updated: number; skipped: number }
type SyncState<T extends Result> = { scope: string; loading: boolean; result: T | null; error: string }
const empty = () => ({ scope: '', loading: false, result: null, error: '' })

/** Model discovery has its own lifetime; it must not lock canvas browsing or follow project switches. */
export function useSettingsModelSync<T extends Result>(run: () => Promise<T>) {
  const [state, setState] = React.useState<SyncState<T>>(empty)
  const current = React.useRef({ scope: '', request: null as object | null })
  const alive = React.useRef(true)
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; current.current.request = null } }, [])
  const reset = React.useCallback(() => {
    current.current = { scope: '', request: null }; setState(empty())
  }, [])
  const start = React.useCallback((scope: string, force = false) => {
    if (!scope) return
    const previous = current.current
    if (previous.scope === scope && (previous.request || !force)) return
    const request = {}
    current.current = { scope, request }
    setState(old => ({ scope, loading: true, result: old.scope === scope ? old.result : null, error: '' }))
    void Promise.resolve().then(run).then(result => {
      // The catalog may have changed after the settings dialog closed.
      notifyModelOptionsRefresh()
      if (!alive.current || current.current.request !== request) return
      current.current = { scope, request: null }
      setState({ scope, loading: false, result, error: '' })
    }, error => {
      if (!alive.current || current.current.request !== request) return
      current.current.request = null
      setState(old => ({ ...old, loading: false, error: error instanceof Error ? error.message : String(error) }))
    })
  }, [run])
  return { ...state, start, reset }
}
