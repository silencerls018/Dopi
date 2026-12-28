import { useEffect, useState } from 'react'
import { importWithRetry } from './chunkLoad'

// A view with its own loading UI can mount as soon as its import settles, without
// suspending (and delaying) the next render of its parent or a nested lazy view.
export function deferredView<T>(load: () => Promise<T>) {
  let ready: T | undefined
  let pending: Promise<T> | undefined

  function prepare(): Promise<T> {
    if (ready) return Promise.resolve(ready)
    pending ??= importWithRetry(load)
      .then(component => {
        ready = component
        return component
      })
      .finally(() => { pending = undefined })
    return pending
  }

  function useView() {
    const [view, setView] = useState(() => ready)
    const [error, setError] = useState<Error>()
    useEffect(() => {
      if (view) return
      let active = true
      void prepare().then(component => {
        if (active) setView(() => component)
      }, reason => {
        if (active) setError(reason instanceof Error ? reason : new Error(String(reason)))
      })
      return () => { active = false }
    }, [view])
    return { view, error }
  }

  return { prepare, useView }
}
