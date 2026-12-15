export type TapnowSite = 'media' | 'ai'

/** Account state only. OAuth credentials stay in the desktop main process. */
export type TapnowStatus = {
  connected: boolean
  site: TapnowSite
  pending: boolean
  syncing?: boolean
  message?: string
  balance?: string
  modelCount?: number
  toolCount?: number
  error?: string
}

export type TapnowBridge = {
  status(): Promise<TapnowStatus>
  login(site: TapnowSite): Promise<TapnowStatus>
  refresh(): Promise<TapnowStatus>
  cancel(): Promise<TapnowStatus>
  disconnect(): Promise<TapnowStatus>
}
