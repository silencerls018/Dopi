/** Official CLI JSON contract; no credentials cross the desktop bridge. */
export const OIIOII_VENDOR = 'oiioii'
export type OiioiiModel = {
  id: number; key: string; name: string; domain: 'image' | 'video' | 'audio'; variant?: string
  sizes?: string[]; aspect_ratios?: string[]; durations?: string[]; members_only?: boolean
  reference_image_count_min?: number | null; reference_image_count_max?: number | null
  generation_input_contract: { media: { image?: boolean; video?: boolean; audio?: boolean }; prompt_only_supported: boolean }
  points_cost?: number
}
export type OiioiiStatus = {
  installed: boolean; loggedIn: boolean; version: string; scope: string; backend: string
  needsUpdate?: boolean
  state: 'authenticated' | 'unauthenticated' | 'unavailable'; message: string; tier?: string; points?: number
}
export type OiioiiCanvas = { id: string; name: string }
export type OiioiiCanvasState = { scope: string; projectId: string; canvases: OiioiiCanvas[]; current: OiioiiCanvas | null; missing: boolean }
export type OiioiiCanvasInput = { projectId: string; scope: string; id?: string; name?: string }
export type OiioiiSync = { updated: number; restricted: number; skipped: number }
export type OiioiiBridge = {
  status: () => Promise<OiioiiStatus>
  install: () => Promise<void>
  login: () => Promise<OiioiiStatus>
  logout: () => Promise<void>
  syncModels: () => Promise<OiioiiSync>
  canvases: (projectId: string) => Promise<OiioiiCanvasState>
  selectCanvas: (input: OiioiiCanvasInput) => Promise<OiioiiCanvasState>
  createCanvas: (input: OiioiiCanvasInput) => Promise<OiioiiCanvasState>
  openCanvas: (input: OiioiiCanvasInput) => Promise<void>
}
