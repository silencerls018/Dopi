import type { HermesConnection } from '@/global'
import { HermesGateway } from '@/hermes'
import { JsonRpcGatewayError } from '@hermes/shared'
import { reportPrimaryGatewayState, setPrimaryGateway, setPrimaryGatewayConnectionId } from '@/store/gateway'

type ProjectRequest = <T>(profile: string, method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<T>

// Activating a native chat replaces the primary gateway. Both the initial
// gateway and each chat gateway must honor the registry's explicit target.
export function createBotProjectGateway(primaryProfile: string, request: ProjectRequest): HermesGateway {
  const gateway = Object.assign(new HermesGateway(), {
    request: <T>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number) =>
      request<T>(String(params.profile || primaryProfile), method, params, timeoutMs).catch(error => {
        // Core Connectors distinguishes sign-in, policy conflicts and transport
        // failures by the official error class as well as its code/reason.
        if (error instanceof Error && 'code' in error && typeof error.code === 'number') {
          throw new JsonRpcGatewayError(error.message, { code: error.code, ...('data' in error ? { data: error.data } : {}) })
        }
        throw error
      }),
  })
  // Electron owns the live WebSocket; native input cards inspect this IPC route.
  Object.defineProperty(gateway, 'connectionState', { get: () => 'open' })
  return gateway
}

/** Native capability components use the core gateway registry, not plugin host.request.
 * Electron already owns the project's sockets; expose its profile routing to that registry.
 */
export function installBotCapabilityGateway(primaryProfile: string, request: ProjectRequest): void {
  const route = async (profile = primaryProfile): Promise<HermesConnection> => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error('Invalid BOT profile')
    // Descriptor only: sharedPrimary keeps the official registry on this IPC
    // transport. No private socket URL/token leaves Electron.
    return { profile, connectionId: 'local', mode: 'local', sharedPrimary: true,
      registryScoped: true, baseUrl: '', wsUrl: '', token: '', logs: [],
      isFullscreen: false, nativeOverlayWidth: 0, windowButtonPosition: null }
  }
  Object.assign(window.hermesDesktop, {
    getConnection: route,
    getConnectionFor: ({ connectionId, profile }: { connectionId: string; profile: string }) => {
      if (connectionId !== 'local') return Promise.reject(new Error('当前项目不能连接其他来源'))
      return route(profile)
    },
  })
  const gateway = createBotProjectGateway(primaryProfile, request)
  setPrimaryGateway(gateway, primaryProfile)
  setPrimaryGatewayConnectionId('local', 'local')
  reportPrimaryGatewayState('open')
}
