import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { creativeRoot } from './flovaCli'
import type { CreativeModel, CreativeProject, CreativeProvider } from './creativeMediaContract'

export type CreativeJob = {
  id: string; provider: CreativeProvider; scope: string; projectId: string; model: CreativeModel; createdAt: string; prompt: string
  status: 'queued' | 'running' | 'waiting' | 'uncertain' | 'ready' | 'succeeded' | 'failed'; stage: string; error: string; urls: string[]
  remote?: CreativeProject; conversationId?: string; runId?: string; planTaskId?: string; storyTaskId?: string
  plan?: Record<string, unknown>; pending?: unknown[]; sources?: string[]; files?: { path: string; mime: string; source: string }[]; imported?: Record<string, string>; lastChecked?: number
}
export function creativeJobDir(p: CreativeProvider, id: string) {
  if (!/^creative-[a-f\d-]{36}$/.test(id)) throw new Error('任务标识无效。')
  return path.join(creativeRoot(p), 'jobs', id)
}
export const saveCreativeJob = (job: CreativeJob) => writeJsonFileAtomic(path.join(creativeJobDir(job.provider, job.id), 'job.json'), job)
export const readCreativeJob = (p: CreativeProvider, id: string): CreativeJob => JSON.parse(fs.readFileSync(path.join(creativeJobDir(p, id), 'job.json'), 'utf8'))
export function listCreativeJobs(p: CreativeProvider, projectId: string, scope: string) {
  const root = path.join(creativeRoot(p), 'jobs')
  if (!fs.existsSync(root)) return []
  const jobs: CreativeJob[] = []
  for (const id of fs.readdirSync(root)) {
    try { const job = readCreativeJob(p, id); if (job.provider === p && job.projectId === projectId && job.scope === scope) jobs.push(job) } catch { /* Ignore incomplete writes, never infer a new submission. */ }
  }
  return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter((job, index) => !['succeeded', 'failed'].includes(job.status) || index < 30)
}
export const creativeJobResult = (job: CreativeJob) => ({ response: { submit_id: job.id, gen_status: ['succeeded', 'failed', 'queued'].includes(job.status) ? job.status : 'running', video_url: job.urls, fail_reason: job.error }, request: { provider: job.provider, remoteProjectId: job.remote?.id, modelId: job.model.id } })
