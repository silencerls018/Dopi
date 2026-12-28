/** The official Windows installer must match the desktop version supported by the canvas. */
export const TRAE_CN_DESKTOP_RELEASE = {
  version: '3.4.18',
  windowsDownload: 'https://lf-cdn.trae.com.cn/obj/trae-com-cn/pkg/app/releases/stable/2.3.102387/win32/TRAE_CN-Setup-x64.exe',
} as const

/** Keep the installer pinned independently from releases with a verified renderer mapping. */
export const TRAE_CN_DESKTOP_VERSIONS = [TRAE_CN_DESKTOP_RELEASE.version, '3.4.44'] as const

export const DOUBAO_DESKTOP_CONNECT_LABEL = '打开豆包并连接'

// Older renderer bridges may not expose platform. The host always checks its real OS.
export function supportsDoubaoDesktop(platform: string | undefined) {
  return platform === undefined || platform === 'win32'
}

export const DOUBAO_DESKTOP_WINDOWS_ONLY = '豆包桌面连接目前仅支持 Windows。如需文字和画布工具，可单独配置豆包 CLI。'

export function supportsZCodeInstall(platform: string | undefined, arch?: string) {
  return platform === 'win32' && (arch === undefined || arch === 'x64' || arch === 'arm64')
}

export const CANVAS_SETUP_CLIENTS = ['codex', 'workbuddy', 'qoder', 'gemini', 'trae', 'minimax', 'doubaocli', 'zcode'] as const
export type CanvasSetupClient = typeof CANVAS_SETUP_CLIENTS[number]
export const isCanvasSetupClient = (value: unknown): value is CanvasSetupClient =>
  CANVAS_SETUP_CLIENTS.some(client => client === value)

// Desktop applications manage their own account UI. Check the installed CLI
// for a supported sign-out command before offering it.
export type CanvasLogoutClient = Exclude<CanvasSetupClient, 'zcode'>
export const isCanvasLogoutClient = (value: unknown): value is CanvasLogoutClient =>
  isCanvasSetupClient(value) && value !== 'zcode'

// Existing ZCode desktops manage their own updates, even if a new release is available.
export const supportsCanvasClientUpdate = (client: CanvasSetupClient): client is Exclude<CanvasSetupClient, 'zcode'> =>
  client !== 'zcode'

export type ClientInstallProgress = {
  phase: 'waiting' | 'downloading' | 'verifying' | 'installing'
  bytes?: number
  total?: number
}

export type CanvasClientSetupState = {
  signingIn?: boolean
  signingOut?: boolean
  loginError?: string
  changed?: { revision: number; action: 'install' | 'update' | 'login' | 'logout' }
  checking?: boolean
  installed?: boolean
  version?: string
  latestVersion?: string
  updateAvailable?: boolean
  progress?: ClientInstallProgress
  error?: string
}

export type CanvasSetupSnapshot = {
  revision: number
  clients: Partial<Record<CanvasSetupClient, CanvasClientSetupState>>
}
