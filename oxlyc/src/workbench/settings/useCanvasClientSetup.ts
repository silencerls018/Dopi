import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ClientPathStatus, NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { onCanvasClientPath } from './canvasClientPathEvents'
import { getDesktopBridge } from '../../desktop/bridge'
import { CANVAS_SETUP_CLIENTS, isCanvasLogoutClient, type CanvasSetupClient, type CanvasSetupSnapshot } from '../../../electron/shared/canvasClientSetup'
import { cancelCanvasLoginCheck, followCanvasLogin, onCanvasLoginCheck } from './canvasLoginChecks'

const empty: CanvasSetupSnapshot = { revision: -1, clients: {} }
type ActionError = { action: 'setup' | 'login'; message: string }
type Change = (client: NativeCanvasAgent, verify: boolean, accountChanged?: boolean, path?: ClientPathStatus, retry?: boolean) => Promise<boolean | void> | void
export function useCanvasClientSetup(active: boolean, onChange: Change) {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.nativeCanvas
  const [snapshot, setSnapshot] = React.useState(empty)
  const [errors, setErrors] = React.useState<Partial<Record<NativeCanvasAgent | 'refresh', ActionError>>>({})
  const [connectingDoubao, setConnectingDoubao] = React.useState(false)
  const doubaoConnection = React.useRef<Promise<void> | null>(null)
  const last = React.useRef(empty)
  const resolvedLoginErrors = React.useRef(new Set<CanvasSetupClient>())
  const changed = React.useRef(onChange)
  changed.current = onChange
  React.useEffect(() => {
    if (!active) return
    return onCanvasLoginCheck(async (client, reason) => {
      const previousError = last.current.clients[client]?.loginError
      const verified = await changed.current(client, true, reason === 'login', undefined, reason === 'retry')
      // Only clear a failure that predates this check. A newer failed login
      // must still offer retry even if the last account used to work.
      if (verified && previousError && last.current.clients[client]?.loginError === previousError) {
        resolvedLoginErrors.current.add(client)
        setSnapshot(previous => ({ ...previous }))
      }
      return verified
    })
  }, [active])
  React.useEffect(() => onCanvasClientPath((client, path, reset) => {
    if (reset && isCanvasLogoutClient(client)) cancelCanvasLoginCheck(client)
    setErrors(previous => previous[client] ? { ...previous, [client]: undefined } : previous)
    changed.current(client, false, reset, path)
  }), [])
  React.useEffect(() => {
    if (!active || !api?.onClientSetupChanged) return
    let alive = true
    const receive = (next: CanvasSetupSnapshot, event = false) => {
      const previous = last.current
      if (!alive || next.revision <= previous.revision) return
      last.current = next
      setSnapshot(next)
      for (const client of CANVAS_SETUP_CLIENTS) {
        const state = next.clients[client]
        const change = state?.changed
        if (state?.loginError !== previous.clients[client]?.loginError) resolvedLoginErrors.current.delete(client)
        if (event && isCanvasLogoutClient(client) && (state?.signingOut || state?.signingIn && !previous.clients[client]?.signingIn && change?.revision !== next.revision)) {
          cancelCanvasLoginCheck(client)
        }
        // A live event can beat the initial IPC snapshot. Don't replay an old
        // login merely because a user opened the settings panel.
        if (change && change.revision > previous.revision && (previous.revision >= 0 || event && change.revision === next.revision)) {
          setErrors(current => current[client] ? { ...current, [client]: undefined } : current)
          if (isCanvasLogoutClient(client) && change.action === 'login') {
            if (event) followCanvasLogin(client, change.revision)
            else void changed.current(client, true, true)
          } else {
            if (isCanvasLogoutClient(client)) cancelCanvasLoginCheck(client)
            void changed.current(client, change.action !== 'install', change.action === 'login' || change.action === 'logout')
          }
        }
      }
    }
    const unsubscribe = api.onClientSetupChanged(next => receive(next, true))
    void api.clientSetup().then(receive).catch(reason => { if (alive) setErrors(previous => ({ ...previous, refresh: { action: 'setup', message: String(reason) } })) })
    return () => { alive = false; unsubscribe() }
  }, [active, api])

  const invoke = async (key: NativeCanvasAgent | 'refresh', operation: () => Promise<unknown> | undefined, action: ActionError['action'] = 'setup') => {
    setErrors(previous => ({ ...previous, [key]: undefined }))
    try { await operation() } catch (reason) {
      setErrors(previous => ({ ...previous, [key]: { action, message: reason instanceof Error ? reason.message : String(reason) } }))
    }
  }
  const login = (client: NativeCanvasAgent, region?: 'cn' | 'global') => {
    const signIn = () => invoke(client, async () => {
      if (!api?.login) throw new Error(t('settings.connections.canvasAgents.unavailable'))
      const before = last.current.revision
      const result = await api.login(client, region)
      if (!result.ok) throw new Error(result.error || (client === 'doubao'
        ? t('settings.connections.canvasAgents.doubaoConnectFailed') : t('settings.connections.canvasAgents.loginFailed')))
      if (client === 'doubao') void changed.current(client, true)
      if (isCanvasLogoutClient(client) && (last.current.clients[client]?.changed?.revision ?? -1) <= before) {
        // Some older bridges only return the new state through clientSetup.
        const change = (await api.clientSetup?.().catch(() => undefined))?.clients[client]?.changed
        if (change?.action === 'login' && change.revision > before) followCanvasLogin(client, change.revision)
        else if ((last.current.clients[client]?.changed?.revision ?? -1) <= before) followCanvasLogin(client)
      }
    }, 'login')
    if (client !== 'doubao') return signIn()
    if (doubaoConnection.current) return doubaoConnection.current
    setConnectingDoubao(true)
    doubaoConnection.current = signIn().finally(() => {
      doubaoConnection.current = null
      setConnectingDoubao(false)
    })
    return doubaoConnection.current
  }
  const clients = { ...snapshot.clients }
  for (const client of resolvedLoginErrors.current) clients[client] = { ...clients[client], loginError: undefined }
  return { clients, errors, connectingDoubao, available: !!api?.installClient,
    checking: CANVAS_SETUP_CLIENTS.some(client => snapshot.clients[client]?.checking),
    refresh: (client?: CanvasSetupClient) => invoke(client ?? 'refresh', () => api?.refreshClients?.(client)),
    run: (client: CanvasSetupClient, action: 'install' | 'update') => invoke(client, () => api?.installClient?.(client, action)),
    login,
  }
}
export type CanvasClientSetup = ReturnType<typeof useCanvasClientSetup>
