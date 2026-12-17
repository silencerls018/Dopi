/** Managed Updream connection. The API key is accepted only on login. */
export const UPDREAM_VENDOR = 'updream'
export function isUpdreamKey(value: string): boolean {
  return typeof value === 'string' && /^sk-[\x21-\x7e]{1,2048}$/.test(value)
}
export function isUpdreamTeamId(value: string): boolean {
  return typeof value === 'string' && (!value || /^[1-9]\d{0,19}$/.test(value))
}
export type UpdreamLoginInput = { apiKey: string; teamId?: string }
export type UpdreamStatus = {
  installed: boolean
  version: string
  needsUpdate?: boolean
  configured?: boolean
  loggedIn: boolean
  scope: string
  backend: string
  accountName?: string
  teamId?: string
  modelsInitialized?: boolean
  state: 'authenticated' | 'unauthenticated' | 'unavailable'
  message: string
  tier?: string
  points?: number
}
export type UpdreamCanvas = { id: string; name: string }
export type UpdreamCanvasState = {
  scope: string
  projectId: string
  canvases: UpdreamCanvas[]
  current: UpdreamCanvas | null
  missing: boolean
}
export type UpdreamCanvasInput = { projectId: string; scope: string; id?: string; name?: string; requestId?: string }
export type UpdreamSync = { updated: number; restricted: number; skipped: number; message?: string }
export type UpdreamBridge = {
  status: () => Promise<UpdreamStatus>
  install: () => Promise<void>
  openKeyPage: () => Promise<void>
  login: (input: UpdreamLoginInput) => Promise<UpdreamStatus>
  logout: () => Promise<void>
  syncModels: () => Promise<UpdreamSync>
  canvases: (projectId: string) => Promise<UpdreamCanvasState>
  selectCanvas: (input: UpdreamCanvasInput) => Promise<UpdreamCanvasState>
  createCanvas: (input: UpdreamCanvasInput) => Promise<UpdreamCanvasState>
  openCanvas: (input: UpdreamCanvasInput) => Promise<void>
}
