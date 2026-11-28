export type LibtvMcpStatus = {
  enabled: boolean
  authorized: boolean
  connected: boolean
  pending: boolean
  toolCount: number
  message: string
}

export type LibtvMcpBridge = {
  status: () => Promise<LibtvMcpStatus>
  loginStart: () => Promise<{ ok: boolean; message: string }>
  cancelLogin: () => Promise<void>
  setEnabled: (enabled: boolean) => Promise<void>
  logout: () => Promise<void>
}
