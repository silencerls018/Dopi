import type { MediaCliModel } from './mediaCliContract'

export type CreativeProvider = 'flova' | 'seko' | 'skywork'
export const CREATIVE_NAMES = { flova: 'Flova', seko: 'Seko', skywork: '天工 · Skywork' } as const
export const isCreativeProvider = (p: unknown): p is CreativeProvider => p === 'flova' || p === 'seko' || p === 'skywork'
export type CreativeModel = Omit<MediaCliModel, 'provider'> & { provider: CreativeProvider }
export const creativeModelKey = (m: Pick<CreativeModel, 'provider' | 'id'>) => `${m.provider}:${m.id}`
export type CreativeStatus = { installed: boolean; connected: boolean; scope: string; version: string; message: string; modelsInitialized: boolean }
export type CreativeProject = { id: string; name: string; url?: string }
export type CreativeSelection = { projectId: string; scope: string; id: string }
export type CreativeProjects = { scope: string; projects: CreativeProject[]; current: CreativeProject | null }
export type CreativeJobView = {
  id: string; createdAt: string; prompt: string; status: string; stage: string; error: string
  plan?: Record<string, unknown>; pending?: unknown[]; canConfirm: boolean; canOpen: boolean
}
export type CreativeMediaBridge = {
  status(p: CreativeProvider): Promise<CreativeStatus>
  login(): Promise<void>
  saveKey(p: CreativeProvider, key: string): Promise<void>
  disconnect(p: CreativeProvider): Promise<void>
  sync(p: CreativeProvider): Promise<{ updated: number; skipped: number }>
  projects(projectId: string): Promise<CreativeProjects>
  select(input: CreativeSelection): Promise<CreativeProject>
  createProject(input: { projectId: string; scope: string; name: string; requestId: string }): Promise<void>
  open(p: CreativeProvider, projectId?: string, jobId?: string): Promise<void>
  jobs(p: CreativeProvider, projectId: string): Promise<CreativeJobView[]>
  confirmPlan(projectId: string, jobId: string, scope: string): Promise<void>
}
