import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import type { LibtvStatus } from '../../ui/onboarding/LibtvCard'
import type { LibtvMcpStatus } from '../../desktop/libtvMcpBridgeTypes'

export function useLibtvConnection() {
  const [cli, setCli] = React.useState<LibtvStatus | null>(null)
  const [mcp, setMcp] = React.useState<LibtvMcpStatus | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(false)
  const alive = React.useRef(false)
  const pending = React.useRef<Promise<void> | null>(null)
  const refreshAgain = React.useRef(false)
  const refresh = React.useCallback((): Promise<void> => {
    if (pending.current) { refreshAgain.current = true; return pending.current }
    const bridge = getDesktopBridge()
    setLoading(true)
    pending.current = (async () => {
      const results = await Promise.allSettled([bridge?.libtv?.status(), bridge?.libtvMcp?.status()])
      if (!alive.current) return
      setError(results.some(result => result.status === 'rejected'))
      const [local, remote] = results
      if (remote.status === 'fulfilled') setMcp(remote.value ?? null)
      if (local.status === 'fulfilled') {
        setCli(local.value ?? null)
        const connected = Boolean(local.value?.loggedIn && !local.value.needsUpdate)
        // Retain the existing model gate without synchronous IPC or repeated credential writes.
        const catalog = bridge?.modelCatalog
        if (local.value && local.value.connectionState !== 'unavailable' && (catalog?.listVendorsAsync || catalog?.settingsSnapshot)) {
          try {
            const vendors = catalog.listVendorsAsync
              ? await catalog.listVendorsAsync()
              : (await catalog.settingsSnapshot!()).vendors
            if (!alive.current || refreshAgain.current) return
            const vendor = vendors.find(item => (item as Record<string, unknown>)?.key === 'libtv-live') as Record<string, unknown> | undefined
            if (Boolean(vendor?.hasApiKey) !== connected) {
              if (connected) await catalog.upsertVendorApiKeyAsync?.('libtv-live', { apiKey: 'libtv-session', enabled: true })
              else await catalog.clearVendorApiKeyAsync?.('libtv-live')
              notifyModelOptionsRefresh()
            }
          } catch { if (alive.current) setError(true) }
        }
      }
    })().catch(() => { if (alive.current) setError(true) }).finally(() => {
      pending.current = null
      if (alive.current) {
        setLoading(false)
        if (refreshAgain.current) { refreshAgain.current = false; void refresh() }
      }
    })
    return pending.current
  }, [])
  React.useEffect(() => {
    alive.current = true
    void refresh()
    const update = () => { void refresh() }
    // CLI actions call refresh directly; MCP actions publish through setMcp.
    // Focus also catches account changes made in the external login window.
    window.addEventListener('focus', update)
    return () => { alive.current = false; window.removeEventListener('focus', update) }
  }, [refresh])
  return { cli, mcp, loading, error, refresh, setMcp, connected: Boolean(cli?.loggedIn || mcp?.authorized) }
}

export type LibtvConnection = ReturnType<typeof useLibtvConnection>
