import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { mediaCliRoot } from './mediaCliProcess'
import type { MediaCliCanvas, MediaCliModel, MediaCliProvider } from './mediaCliContract'
export type MediaCliJob = {
  id: string; provider: MediaCliProvider; projectId: string; scope: string; canvas: MediaCliCanvas; model: MediaCliModel; modeId: string
  status: 'submitting' | 'queued' | 'running' | 'succeeded' | 'failed'; error: string; urls: string[]
  threadId?: string; runId?: string; nodeId?: string; taskId?: string; receipt?: string
  imported?: Record<string, string>; published?: Record<string, string>; pendingPublish?: string; stage?: string
}
export function mediaCliJobDir(p: MediaCliProvider, id: string) {
  if (!/^media-cli-[a-f\d-]{36}$/.test(id)) throw new Error('媒体任务标识无效。')
  return path.join(mediaCliRoot(p), 'jobs', id)
}
export const saveMediaCliJob = (job: MediaCliJob) => writeJsonFileAtomic(path.join(mediaCliJobDir(job.provider, job.id), 'job.json'), job)
export function readMediaCliJob(p: MediaCliProvider, id: string): MediaCliJob { return JSON.parse(fs.readFileSync(path.join(mediaCliJobDir(p, id), 'job.json'), 'utf8')) as MediaCliJob }
export const mediaCliJobResult = (job: MediaCliJob) => ({ response: { submit_id: job.id, gen_status: job.status, video_url: job.urls, fail_reason: job.error }, request: { provider: job.provider, canvasId: job.canvas.id, modelId: job.model.id } })
