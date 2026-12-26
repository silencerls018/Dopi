import { supportsWindowsClientPath, type NativeCanvasAgent, type NativeCanvasBridge } from '../../../electron/shared/nativeCanvas'
import type { NativeNetworkProvider } from '../../../electron/ai/nativeAccountNetworkTypes'
import type { NativeMediaProvider } from '../../desktop/nativeMediaBridgeTypes'
import { isCanvasSetupClient, supportsZCodeInstall, TRAE_CN_DESKTOP_RELEASE, type CanvasSetupClient } from '../../../electron/shared/canvasClientSetup'
import { getDesktopBridge } from '../../desktop/bridge'

export type CanvasAgentConnectionStatus = Awaited<ReturnType<NativeCanvasBridge['connectionStatus']>>
export type CanvasAgentSetup = {
  docsUrl: string
  login: boolean
  media?: NativeMediaProvider
  network?: NativeNetworkProvider
}

/** Official install instructions for the actual client used by each canvas runtime. */
export const canvasAgentSetup: Record<NativeCanvasAgent, CanvasAgentSetup> = {
  codex: { docsUrl: 'https://developers.openai.com/codex/cli/', login: true, media: 'codex', network: 'codex' },
  workbuddy: { docsUrl: 'https://www.codebuddy.cn/docs/cli/installation', login: true, media: 'workbuddy', network: 'workbuddy' },
  qoder: { docsUrl: 'https://docs.qoder.com/cli/installation', login: true, media: 'qoder', network: 'qoder' },
  gemini: { docsUrl: 'https://antigravity.google/docs/cli/tutorial', login: true, media: 'antigravity', network: 'antigravity' },
  doubao: { docsUrl: 'https://www.doubao.com/download', login: true },
  doubaocli: { docsUrl: 'https://www.doubao.com/work/docs/zh-cn/doubao-cli', login: true, network: 'doubaocli' },
  trae: { docsUrl: 'https://docs.trae.cn/cli_get-started-with-trae-cli-2', login: true, network: 'trae' },
  minimax: { docsUrl: 'https://code.minimax.io/docs/cli/quick-start', login: true, network: 'minimax' },
  traedesktop: { docsUrl: 'https://www.trae.cn/download', login: true },
  zcode: { docsUrl: 'https://zcode.z.ai/cn', login: true },
}

export type CanvasAgentConnectionState = 'unchecked' | 'notInstalled' | 'installed' | 'needLogin' | 'modelsPending' | 'noModels' | 'ready' | 'error'
export function canInstallCanvasClient(agent: NativeCanvasAgent): agent is CanvasSetupClient {
  return isCanvasSetupClient(agent) && (agent !== 'zcode' || supportsZCodeInstall(getDesktopBridge()?.platform))
}

export function canChooseClientPath(client: NativeCanvasAgent) {
  const bridge = getDesktopBridge()
  return bridge?.platform === 'win32' && !!bridge.nativeCanvas?.clientPath && supportsWindowsClientPath(client)
}

export function canvasAgentDownloadUrl(agent: NativeCanvasAgent) {
  if (agent === 'traedesktop' && window.oxlycDesktop?.platform === 'win32') return TRAE_CN_DESKTOP_RELEASE.windowsDownload
  return canvasAgentSetup[agent].docsUrl
}

export function canvasAgentConnectionState(status: CanvasAgentConnectionStatus | null, error = ''): CanvasAgentConnectionState {
  if (error || status?.authState === 'error') return 'error'
  if (!status) return 'unchecked'
  if (!status.installed) return 'notInstalled'
  if (status.authState === 'unknown' && status.modelCount === 0) return 'noModels'
  if (status.authState === 'verified') return status.modelCount === 0 ? 'modelsPending' : 'ready'
  if (status.authState === 'required') return 'needLogin'
  return 'installed'
}
