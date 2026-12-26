import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ClientPathStatus, NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { onCanvasClientPath } from './canvasClientPathEvents'
import { getDesktopBridge } from '../../desktop/bridge'
import { CANVAS_SETUP_CLIENTS, type CanvasSetupClient, type CanvasSetupSnapshot } from '../../../electron/shared/canvasClientSetup'

const empty: CanvasSetupSnapshot = { revision: -1, clients: {} }
type ActionError = { action: 'setup' | 'login'; message: string }
export function useCanvasClientSetup(active: boolean, onChange: (client: NativeCanvasAgent, verify: boolean, accountChanged?: boolean, path?: ClientPathStatus) => void) {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.nativeCanvas
  const [snapshot, setSnapshot] = React.useState(empty)
  const [errors, setErrors] = React.useState<Partial<Record<NativeCanvasAgent | 'refresh', ActionError>>>({})
  const [connectingDoubao, setConnectingDoubao] = React.useState(false)
  const doubaoConnection = React.useRef<Promise<void> | null>(null)
  const last = React.useRef(empty)
  const changed = React.useRef(onChange)
  changed.current = onChange
  React.useEffect(() => onCanvasClientPath((client, path, reset) => {
    setErrors(previous => previous[client] ? { ...previous, [client]: undefined } : previous)
    changed.current(client, false, reset, path)
  }), [])
  React.useEffect(() => {
    if (!active || !api?.onClientSetupChanged) return
    let alive = true
    const receive = (next: CanvasSetupSnapshot) => {
      const previous = last.current
      if (!alive || next.revision <= previous.revision) return
      last.current = next
      setSnapshot(next)
      for (const client of CANVAS_SETUP_CLIENTS) {
        const change = next.clients[client]?.changed
        if (change && previous.revision >= 0 && change.revision > previous.revision) {
          setErrors(current => current[client] ? { ...current, [client]: undefined } : current)
          changed.current(client, change.action !== 'install', change.action === 'login' || change.action === 'logout')
        }
      }
    }
    const unsubscribe = api.onClientSetupChanged(receive)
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
      const result = await api?.login(client, region)
      if (result && !result.ok) throw new Error(result.error || (client === 'doubao'
        ? t('settings.connections.canvasAgents.doubaoConnectFailed') : '登录未完成，请重试。'))
      if (client === 'doubao' && result?.ok) changed.current(client, true)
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
  return { clients: snapshot.clients, errors, connectingDoubao, available: !!api?.installClient,
    checking: CANVAS_SETUP_CLIENTS.some(client => snapshot.clients[client]?.checking),
    refresh: (client?: CanvasSetupClient) => invoke(client ?? 'refresh', () => api?.refreshClients?.(client)),
    run: (client: CanvasSetupClient, action: 'install' | 'update') => invoke(client, () => api?.installClient?.(client, action)),
    login,
  }
}
export type CanvasClientSetup = ReturnType<typeof useCanvasClientSetup>
