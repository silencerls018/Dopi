import { useCanvasClientSetup } from './useCanvasClientSetup'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { NATIVE_CANVAS_AGENTS, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { isCanvasLogoutClient, type CanvasSetupClient } from '../../../electron/shared/canvasClientSetup'
import { canvasAgentConnectionState, canvasAgentSetup, type CanvasAgentConnectionStatus } from './canvasAgentSetup'
import { followCanvasLogin, verifyCanvasLogin } from './canvasLoginChecks'

export type CanvasAgentConnection = {
  status: CanvasAgentConnectionStatus | null
  pending: 'detect' | 'verify' | 'login' | null
  error: string
  loginOpened: boolean
}
const empty = (): CanvasAgentConnection => ({ status: null, pending: null, error: '', loginOpened: false })

/** Opening settings only inspects local installation. Verification and login are explicit actions. */
export function useCanvasAgentConnections(selected: NativeCanvasAgent | null, active = true) {
  const { t } = useTranslation()
  const [connections, setConnections] = React.useState(() => Object.fromEntries(NATIVE_CANVAS_AGENTS.map(agent => [agent, empty()])) as Record<NativeCanvasAgent, CanvasAgentConnection>)
  const [scanning, setScanning] = React.useState(false)
  const reads = React.useRef(new Map<NativeCanvasAgent, Promise<boolean | void>>())
  const alive = React.useRef(true)
  const locks = React.useRef(new Set<NativeCanvasAgent>())
  const api = getDesktopBridge()?.nativeCanvas
  const update = React.useCallback((agent: NativeCanvasAgent, patch: Partial<CanvasAgentConnection>) => {
    if (alive.current) setConnections(previous => ({ ...previous, [agent]: { ...previous[agent], ...patch } }))
  }, [])
  React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const refresh = React.useCallback(async (agent: NativeCanvasAgent, verify = false) => {
    if (locks.current.has(agent)) return
    if (!api?.connectionStatus) { update(agent, { error: t('settings.connections.canvasAgents.unavailable') }); return }
    locks.current.add(agent)
    update(agent, { pending: verify ? 'verify' : 'detect', error: '', loginOpened: false })
    const read = api.connectionStatus(agent, verify).then(status => {
      if (!alive.current) return
      setConnections(previous => {
        const old = previous[agent]
        const keepVerified = !verify && status.authState === 'unknown' && status.installed && old.status?.authState === 'verified'
          && old.status.resolvedPath === status.resolvedPath && old.status.configuredPath === status.configuredPath
        return { ...previous, [agent]: { ...old, status: keepVerified ? old.status : status } }
      })
      if (status.installed && canvasAgentConnectionState(status) !== 'noModels') return status.authState === 'verified'
    }).catch(reason => {
      update(agent, { error: reason instanceof Error ? reason.message : String(reason) })
      return false
    })
      .finally(() => { reads.current.delete(agent); locks.current.delete(agent); update(agent, { pending: null }) })
    reads.current.set(agent, read)
    return read
  }, [api, t, update])

  React.useEffect(() => {
    if (active && selected) void refresh(selected, false)
  }, [selected, active, refresh])

  const login = React.useCallback(async (agent: NativeCanvasAgent) => {
    if (!canvasAgentSetup[agent].login || !connections[agent].status?.installed || locks.current.has(agent)) return
    if (!api?.login) { update(agent, { error: t('settings.connections.canvasAgents.unavailable') }); return }
    locks.current.add(agent)
    update(agent, { pending: 'login', error: '', loginOpened: false })
    try {
      const result = await api.login(agent)
      if (!result.ok) throw new Error(result.error || t('settings.connections.canvasAgents.loginFailed'))
      // Opening an official login window does not prove that the account is ready.
      if (isCanvasLogoutClient(agent)) {
        followCanvasLogin(agent)
        return
      }
      update(agent, { loginOpened: true, status: await api.connectionStatus(agent, false) })
    } catch (reason) { update(agent, { error: reason instanceof Error ? reason.message : String(reason) }) }
    finally { locks.current.delete(agent); update(agent, { pending: null }) }
  }, [api, connections, t, update])

  const setup = useCanvasClientSetup(active, async (agent, verify, accountChanged, path) => {
    await reads.current.get(agent)
    if (!alive.current) return
    if (path && accountChanged) {
      update(agent, { ...empty(), status: { installed: !!path.resolved, authState: 'unknown', message: '',
        configuredPath: path.configured || undefined, resolvedPath: path.resolved || undefined } })
      return
    }
    if (accountChanged) update(agent, { status: null, loginOpened: false })
    return refresh(agent, verify)
  })
  const refreshVersions = async (client?: CanvasSetupClient) => {
    await setup.refresh(client)
    // Refresh the local path without probing the account. A completed update
    // separately publishes a change that rechecks the connection and models.
    if (client && alive.current) await refresh(client)
  }
  const scan = async () => {
    setScanning(true)
    try {
      // Version comparison can select a different Codex than passive path inspection.
      const versions = setup.refresh()
      await Promise.all(NATIVE_CANVAS_AGENTS.map(async agent => {
        if (agent === 'codex') await versions
        if (alive.current) await refresh(agent)
      }))
    }
    finally { if (alive.current) setScanning(false) }
  }
  const checkConnection = (agent: NativeCanvasAgent, verify = false) => {
    if (verify && isCanvasLogoutClient(agent)) return verifyCanvasLogin(agent)
    return refresh(agent, verify)
  }
  return { connections, refresh: checkConnection, login, setup: { ...setup, refresh: refreshVersions }, scan,
    busy: scanning || setup.checking,
    available: Boolean(api?.connectionStatus),
  }
}
