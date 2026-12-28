import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import type { NativeCanvasModels } from '../../../../electron/shared/nativeCanvas'
import { isCanvasPathDialogOpen, onCanvasClientPath } from '../../settings/canvasClientPathEvents'

type AccountState = { scope: string; queueId?: string; account?: string; checking: boolean; message?: string; retry?: boolean }
const idle: AccountState = { scope: '', checking: false }

export function useDoubaoCanvasAccountSwitch(options: {
  enabled: boolean
  scope: string
  busy: boolean
  queueId?: string
  threadAccount?: string
  refresh: (force?: boolean) => Promise<NativeCanvasModels | null>
  restoreChats: (account: string, stillCurrent: () => boolean) => Promise<void>
  onVerified: (account: string) => boolean
}) {
  const latest = React.useRef(options)
  latest.current = options
  const [view, setView] = React.useState(idle)
  const verified = React.useRef<AccountState>(idle)
  const sequence = React.useRef(0)
  const requested = React.useRef<{ queueId?: string }>(undefined)
  const away = React.useRef(false)
  const checkedQueueId = React.useRef<string>(undefined)
  const running = React.useRef(false)

  const publish = React.useCallback((state: AccountState) => {
    verified.current = state
    setView(state)
  }, [])

  const check = React.useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      // A second return can mean another account change while the first probe is
      // in flight. Finish that read, discard it, then probe the desktop again.
      while (requested.current && latest.current.enabled && !latest.current.busy) {
        const { queueId } = requested.current
        requested.current = undefined
        const version = sequence.current
        const { scope, refresh } = latest.current
        const current = () => sequence.current === version && latest.current.enabled && latest.current.scope === scope
        try {
          const runtime = await refresh(true)
          if (!current()) continue
          const account = runtime?.loggedIn && runtime.accountKey
          if (!account) {
            publish({ scope, checking: false })
            continue
          }
          const before = latest.current.threadAccount
          if (queueId) {
            // A background queue may continue only its own already-bound conversation.
            // Leave a changed or unavailable account untouched until the user returns.
            if (queueId === latest.current.queueId && account === before) publish({ scope, checking: false, account, queueId })
            else publish({ scope, checking: false })
            continue
          }
          if (account !== before) {
            await latest.current.restoreChats(account, current)
            if (!current()) continue
            if (!latest.current.onVerified(account)) throw new Error(chatText('暂时无法恢复豆包账号的对话。', 'Could not restore chats for this Doubao account.'))
          }
          publish({ scope, checking: false, account, message: before && before !== account ? chatText('已切换到当前豆包账号的对话。', 'Switched to chats for the current Doubao account.') : undefined })
        } catch (error) {
          if (current()) publish({ scope, checking: false, retry: true, message: error instanceof Error ? error.message : String(error) })
        }
      }
    } finally {
      running.current = false
    }
  }, [publish])

  const invalidate = React.useCallback(() => {
    sequence.current++
    requested.current = undefined
    verified.current = idle
    checkedQueueId.current = undefined
  }, [])
  const request = React.useCallback((queueId?: string) => {
    if (!latest.current.enabled) return
    sequence.current++
    requested.current = { queueId }
    publish({ scope: latest.current.scope, checking: true })
    void check()
  }, [check, publish])
  const checkQueue = React.useCallback(() => {
    const { busy, queueId, threadAccount } = latest.current
    if (!busy && queueId && threadAccount && queueId !== checkedQueueId.current) {
      checkedQueueId.current = queueId
      request(queueId)
    }
  }, [request])
  const refresh = React.useCallback(() => {
    if (away.current) checkQueue()
    else request()
  }, [checkQueue, request])

  React.useLayoutEffect(() => {
    if (!options.enabled) return
    away.current = document.visibilityState === 'hidden' || !document.hasFocus()
    const leave = () => {
      // The native file chooser temporarily takes focus from this window.
      if (away.current || isCanvasPathDialogOpen()) return
      away.current = true
      invalidate()
      publish({ scope: options.scope, checking: true })
      checkQueue()
    }
    const enter = () => {
      if (!away.current || document.visibilityState === 'hidden') return
      away.current = false
      refresh()
    }
    const visibility = () => { if (document.visibilityState === 'hidden') leave(); else enter() }
    const unsubscribe = onCanvasClientPath((client, _path, changed) => {
      if (client !== 'doubao' || !changed) return
      invalidate()
      publish({ scope: options.scope, checking: false })
    })
    window.addEventListener('blur', leave)
    window.addEventListener('focus', enter)
    document.addEventListener('visibilitychange', visibility)
    if (away.current) publish({ scope: options.scope, checking: true })
    refresh()
    return () => {
      unsubscribe()
      invalidate()
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', enter)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [options.enabled, options.scope, checkQueue, invalidate, publish, refresh])

  React.useLayoutEffect(() => {
    if (!options.enabled || options.busy) return
    if (away.current) checkQueue()
    else void check()
  }, [options.enabled, options.busy, options.queueId, options.threadAccount, check, checkQueue])

  const currentAccount = React.useCallback((queueId?: string) => {
    const state = verified.current
    if (away.current && (!queueId || queueId !== state.queueId)) return undefined
    return latest.current.enabled && latest.current.scope === state.scope ? state.account : undefined
  }, [])
  // Switching assistants within one focused window may leave a Doubao job
  // running. Its summary can use the last verified identity for display only.
  // Never use it for navigation, sending, or accessing the account.
  React.useLayoutEffect(() => {
    if (options.enabled || !view.account) return
    const forget = () => setView(idle)
    if (options.scope !== view.scope || view.queueId || document.hidden || !document.hasFocus()) {
      forget()
      return
    }
    const unsubscribe = onCanvasClientPath((client, _path, changed) => {
      if (client === 'doubao' && changed) forget()
    })
    window.addEventListener('blur', forget)
    document.addEventListener('visibilitychange', forget)
    return () => {
      unsubscribe()
      window.removeEventListener('blur', forget)
      document.removeEventListener('visibilitychange', forget)
    }
  }, [options.enabled, options.scope, view])
  const pickerAccount = options.scope === view.scope && !view.queueId ? view.account : undefined
  return { ...(options.enabled && options.scope === view.scope ? view : idle), currentAccount, refresh, pickerAccount }
}
