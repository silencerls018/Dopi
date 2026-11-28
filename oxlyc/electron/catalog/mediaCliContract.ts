/** Public, credential-free contract for the two official media CLI adapters. */
export type MediaCliProvider = 'xiaoyunque' | 'nadou'
export const MEDIA_CLI_NAMES = { xiaoyunque: '小云雀', nadou: '纳逗 Pro' } as const
export const isMediaCliProvider = (value: unknown): value is MediaCliProvider => value === 'xiaoyunque' || value === 'nadou'
export type MediaCliSpace = { id: string; name: string; current?: boolean }
export type MediaCliCanvas = { id: string; name: string; spaceId: string; url?: string; remoteProjectId?: string }
export type MediaCliStatus = { installed: boolean; version: string; loggedIn: boolean; scope: string; message: string; modelsInitialized: boolean; account?: string }
export type MediaCliState = { scope: string; projectId: string; spaces: MediaCliSpace[]; spaceId: string; canvases: MediaCliCanvas[]; current: MediaCliCanvas | null; manual: boolean }
export type MediaCliSelection = { projectId: string; scope: string; spaceId: string; id: string; name?: string }
export type MediaCliSync = { updated: number; skipped: number }
export type MediaCliCreate = { projectId: string; scope: string; spaceId: string; name: string; requestId: string }
export type MediaCliBridge = {
  status: (provider: MediaCliProvider) => Promise<MediaCliStatus>
  install: (provider: MediaCliProvider) => Promise<void>
  login: (provider: MediaCliProvider) => Promise<MediaCliStatus>
  logout: (provider: MediaCliProvider) => Promise<void>
  canvases: (provider: MediaCliProvider, projectId: string, spaceId?: string) => Promise<MediaCliState>
  selectCanvas: (provider: MediaCliProvider, input: MediaCliSelection) => Promise<MediaCliCanvas>
  createCanvas: (provider: MediaCliProvider, input: MediaCliCreate) => Promise<{ canvas: MediaCliCanvas; initializing: boolean }>
  syncModels: (provider: MediaCliProvider) => Promise<MediaCliSync>
  openCanvas: (provider: MediaCliProvider, input: MediaCliSelection) => Promise<void>
}
export type MediaCliScalar = string | number | boolean
export type MediaCliControl = { key: string; label: string; type: 'select' | 'number' | 'text' | 'boolean'; options: { value: MediaCliScalar; label: string }[]; defaultValue?: MediaCliScalar; min?: number; max?: number; step?: number; optional?: boolean }
export type MediaCliSlot = { kind: 'image_ref' | 'first_frame' | 'last_frame' | 'video_ref' | 'audio_ref'; inputKey: string; label: string; min: number; max: number; asArray?: boolean }
export type MediaCliMode = { id: string; label: string; slots: MediaCliSlot[]; params: MediaCliControl[]; defaults: Record<string, unknown>; functionId?: string; flags?: string[] }
export type MediaCliModel = { provider: MediaCliProvider; id: string; name: string; kind: 'image' | 'video'; modes: MediaCliMode[]; raw: Record<string, unknown> }
export const cliRecord = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
export const cliArray = (v: unknown): unknown[] => Array.isArray(v) ? v : []
export const mediaCliModelKey = (m: Pick<MediaCliModel, 'provider' | 'id'>) => `${m.provider}:${m.id}`
