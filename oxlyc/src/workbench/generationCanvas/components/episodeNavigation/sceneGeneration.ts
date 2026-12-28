import type { GenerationCanvasScope } from '../../../../../electron/shared/canvasGenerationDelivery'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { readyMedia } from '../../model/generationResults'
import { plannedGenerationMedium } from '../../runner/catalogTaskResolve'
import type { GenerationQueueBatch, GenerationQueueEntry } from '../../runner/generationQueueStore'

type Medium = 'image' | 'audio' | 'video'
type MediaKind = GenerationCanvasScope['mediaKind']
type Activity = {
  live: Map<string, MediaKind>
  queued: Set<string>
  running: Map<string, string>
}
type Live = { local: ReadonlyMap<string, GenerationCanvasScope>; desktop: readonly GenerationCanvasScope[] }
type Queue = { entries: readonly GenerationQueueEntry[]; batches: Record<string, GenerationQueueBatch> }

// The queue and live registry can both contain the same job. Scope first,
// then deduplicate by run id, never by node name or by the displayed number.
export function projectActivity(projectId: string, { local, desktop }: Live, { entries, batches }: Queue) {
  const activity = new Map<string, Activity>()
  function forCanvas(id: string) {
    let value = activity.get(id)
    if (!value) {
      value = { live: new Map(), queued: new Set(), running: new Map() }
      activity.set(id, value)
    }
    return value
  }
  for (const [id, owner] of local) {
    if (owner.projectId === projectId) forCanvas(owner.canvasId).live.set(id, owner.mediaKind)
  }
  for (const owner of desktop) {
    if (owner.projectId === projectId && owner.runId) forCanvas(owner.canvasId).live.set(owner.runId, owner.mediaKind)
  }
  for (const entry of entries) {
    const owner = batches[entry.batchId]?.owner
    if (owner?.projectId !== projectId) continue
    if (entry.state === 'queued') forCanvas(owner.canvasId).queued.add(entry.nodeId)
    if (entry.state === 'running') forCanvas(owner.canvasId).running.set(entry.nodeId, entry.runId || entry.id)
  }
  return activity
}

const priority = { idle: 0, done: 1, incomplete: 2, queued: 3, running: 4 }
export type GenerationSummary = Readonly<{ phase: keyof typeof priority; video: number; image: number; audio: number }>
const idle: GenerationSummary = { phase: 'idle', video: 0, image: 0, audio: 0 }
const media = (kind: unknown): kind is Medium => kind === 'video' || kind === 'image' || kind === 'audio'

// Counts always describe the displayed phase. A partially failed batch is
// never advertised as completed, even if another scene finished successfully.
export function combineGeneration(items: Iterable<GenerationSummary>): GenerationSummary {
  let total = idle
  for (const item of items) {
    if (priority[item.phase] > priority[total.phase]) total = item
    else if (item.phase === total.phase && item.phase !== 'idle') {
      total = { phase: total.phase, video: total.video + item.video, image: total.image + item.image, audio: total.audio + item.audio }
    }
  }
  return total
}

function mediaKind(node: GenerationCanvasNode) {
  const run = node.runs?.[0]
  const kind = run?.taskKind ?? node.progress?.taskKind
  if (media(kind)) return kind
  if (kind === 'text' || kind === 'model3d') return
  if (run?.status === 'success' && media(node.result?.type)) return node.result.type
  if (run?.query?.taskKind === 'transcribe') return
  return plannedGenerationMedium(node)
}

// Snapshots are immutable. Retain no node or result references. Switching
// scenes or receiving a progress tick must not rescan every inactive canvas.
const saved = new WeakMap<readonly GenerationCanvasNode[], { work?: Activity; summary: GenerationSummary }>()

export function sceneGeneration(nodes: readonly GenerationCanvasNode[], work?: Activity): GenerationSummary {
  const cached = saved.get(nodes)
  if (cached && cached.work === work) return cached.summary
  const live = new Map(work?.live)
  const queued = { ...idle, phase: 'queued' as const }
  const done = { ...idle, phase: 'done' as const }
  let incomplete = false
  for (const node of nodes) {
    if (!node?.id) continue
    const run = node.runs?.[0]
    const queuedHere = work?.queued.has(node.id)
    const runningId = work?.running.get(node.id)
    if (!run && !queuedHere && !runningId) continue
    if (queuedHere || (runningId && !live.has(runningId))) {
      const planned = plannedGenerationMedium(node)
      if (planned && queuedHere) queued[planned]++
      if (planned && runningId && !live.has(runningId)) live.set(runningId, planned)
    }
    if (!run?.id) continue
    const kind = mediaKind(node)
    if (!kind) continue
    if (live.has(run.id) && !live.get(run.id)) live.set(run.id, kind)
    // Imports, pasted assets and generated siblings also use status=success.
    // Only a matching successful generation record counts as a finished job.
    if (run.status !== 'success' || node.status !== 'success') {
      incomplete = true
      continue
    }
    const result = run.resultId && node.result?.id !== run.resultId
      ? node.history?.find(item => item?.id === run.resultId) : node.result
    if (result?.type === kind && readyMedia(result)) done[kind]++
    else incomplete = true
  }
  const running = { ...idle, phase: 'running' as const }
  for (const kind of live.values()) if (media(kind)) running[kind]++
  const summary = running.audio || running.video || running.image ? running
    : queued.audio || queued.video || queued.image ? queued
    : incomplete ? { ...idle, phase: 'incomplete' as const }
    : done.audio || done.video || done.image ? done : idle
  saved.set(nodes, { work, summary })
  return summary
}
