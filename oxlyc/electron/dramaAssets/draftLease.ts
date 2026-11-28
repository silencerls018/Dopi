import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import { projectIdFromUrl, watchCanvasProjectWindow } from '../ai/canvasProjectWindow'

const activeDrafts = new Map<string, { owner: number; token: string; signal: AbortSignal; release(): void }>()
const activeSegments = new WeakSet<AbortSignal>()

export function activeDramaDraftOwner(projectId: string) {
  return activeDrafts.get(projectId)?.owner
}

export function windowHasDramaDraft(ownerId: number) {
  return [...activeDrafts.values()].some(job => job.owner === ownerId)
}

export function beginDramaDraft(projectId: string, sender: WebContents) {
  if (projectIdFromUrl(sender.getURL()) !== projectId) throw new Error('拆解只能在本项目窗口中启动。')
  if (activeDrafts.has(projectId)) throw new Error('该项目已有剧本正在拆解，请等待当前任务结束。')
  const token = randomUUID()
  const controller = new AbortController()
  const release = () => {
    if (activeDrafts.get(projectId)?.token !== token) return
    activeDrafts.delete(projectId)
    unwatch()
    controller.abort()
  }
  const unwatch = watchCanvasProjectWindow(sender, null, release)
  activeDrafts.set(projectId, { token, owner: sender.id, signal: controller.signal, release })
  return token
}

export function endDramaDraft(projectId: string, ownerId: number, token: unknown) {
  const job = activeDrafts.get(projectId)
  if (job && job.owner === ownerId && job.token === token) job.release()
}

export function requireActiveDramaDraft(projectId: string, ownerId: number, token: unknown): AbortSignal {
  const job = activeDrafts.get(projectId)
  if (!job || job.owner !== ownerId || job.token !== token) throw new Error('拆解任务已失效，请回到所属项目后继续分析。')
  return job.signal
}

export function reserveDramaDraftSegment(signal: AbortSignal): () => void {
  signal.throwIfAborted()
  if (activeSegments.has(signal)) throw new Error('当前拆解分段仍在运行。')
  activeSegments.add(signal)
  return () => { activeSegments.delete(signal) }
}
