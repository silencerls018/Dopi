import { create } from 'zustand'
import { isAmbientDragTrial } from './ambientDragTrial'
import { getDesktopBridge } from '../desktop/bridge'
import { parseOxlycLocalAssetUrl } from './oxlycLocalAssetUrl'
import { useGenerationCanvasStore } from '../workbench/generationCanvas/store/generationCanvasStore'
import { releaseCanvasMediaResources, setCanvasMediaPerformanceMode } from '../workbench/generationCanvas/nodes/canvasImageBitmapCache'
import type { PreviewResult } from '../../electron/media/previewCacheContract'

export type CanvasPreview = { status: 'pending' | 'ready' | 'failed'; result?: PreviewResult }
type State = { enabled: boolean; entries: Record<string, CanvasPreview>; completed: number; cached: number; checking: number; failed: number; total: number }
export const useCanvasPerformanceStore = create<State>(() => ({ enabled: false, entries: {}, completed: 0, cached: 0, checking: 0, failed: 0, total: 0 }))
type Job = { url: string; kind: 'image' | 'video'; projectId: string }
const jobs: Job[] = []
const checks: Job[] = []
let checkScheduled = false
// Only IDs survive project release, so disabling the mode can still honor the
// disk-cache retention preference for every project visited in this mode session.
const cleanupProjectIds = new Set<string>()
let running = false
let epoch = 0
let blockedUntil = 0
let pointerHeld = false
let wake: ReturnType<typeof setTimeout> | undefined

function scheduleChecks(): void {
  if (checkScheduled || !checks.length) return
  checkScheduled = true
  queueMicrotask(() => { checkScheduled = false; void checkCache() })
}
async function checkCache(): Promise<void> {
  const batch = checks.splice(0, 128)
  if (!batch.length) return
  const version = epoch
  useCanvasPerformanceStore.setState((state) => ({ checking: state.checking + batch.length }))
  try {
    const api = getDesktopBridge()?.previewCache
    const results = api?.lookup ? await api.lookup(batch) : batch.map(() => null)
    if (version !== epoch) return
    const entries = { ...useCanvasPerformanceStore.getState().entries }
    let cached = 0
    batch.forEach((job, index) => {
      const result = results[index]
      if (result) { entries[job.url] = { status: 'ready', result }; cached += 1 }
      else jobs.push(job)
    })
    useCanvasPerformanceStore.setState((state) => ({ entries, cached: state.cached + cached }))
  } catch {
    if (version === epoch) jobs.push(...batch)
  } finally {
    if (version === epoch) useCanvasPerformanceStore.setState((state) => ({ checking: state.checking - batch.length }))
    scheduleChecks()
    schedule()
  }
}

function schedule(): void {
  if (!wake && jobs.length && useCanvasPerformanceStore.getState().enabled) wake = setTimeout(() => { wake = undefined; void pump() }, 500)
}
async function pump(): Promise<void> {
  if (isAmbientDragTrial()) { schedule(); return }
  if (running || !useCanvasPerformanceStore.getState().enabled || !jobs.length) return
  if (pointerHeld || Date.now() < blockedUntil || document.hidden || Array.from(document.querySelectorAll<HTMLMediaElement>('video, audio')).some((media) => !media.paused && !media.ended)) { schedule(); return }
  const job = jobs.shift()!
  const version = epoch
  running = true
  try {
    const api = getDesktopBridge()?.previewCache
    if (!api) throw new Error('Preview cache unavailable')
    const result = await api.generate(job)
    if (version === epoch) useCanvasPerformanceStore.setState((state) => ({ entries: { ...state.entries, [job.url]: { status: 'ready', result } }, completed: state.completed + 1 }))
  } catch {
    if (version === epoch) useCanvasPerformanceStore.setState((state) => ({ entries: { ...state.entries, [job.url]: { status: 'failed' } }, failed: state.failed + 1 }))
  } finally { running = false; schedule() }
}
export function enqueueCanvasPreview(url: string, kind: 'image' | 'video', priority = false): void {
  const state = useCanvasPerformanceStore.getState()
  if (!state.enabled || !url) return
  if (state.entries[url]) {
    if (priority) {
      for (const queue of [checks, jobs]) {
        const index = queue.findIndex((job) => job.url === url)
        if (index > 0) queue.unshift(...queue.splice(index, 1))
      }
    }
    return
  }
  const projectId = parseOxlycLocalAssetUrl(url)?.projectId
  if (!projectId) {
    useCanvasPerformanceStore.setState({ entries: { ...state.entries, [url]: { status: 'failed' } }, failed: state.failed + 1, total: state.total + 1 })
    return
  }
  cleanupProjectIds.add(projectId)
  useCanvasPerformanceStore.setState({ entries: { ...state.entries, [url]: { status: 'pending' } }, total: state.total + 1 })
  const job = { url, kind, projectId }
  if (priority) checks.unshift(job); else checks.push(job)
  scheduleChecks()
}
function enqueueProject(): void {
  const state = useCanvasPerformanceStore.getState()
  if (!state.enabled) return
  const added: Record<string, CanvasPreview> = {}
  let failed = 0
  for (const node of useGenerationCanvasStore.getState().nodes) {
    const result = node.result
    if (!result?.url || (result.type !== 'image' && result.type !== 'video') || state.entries[result.url] || added[result.url]) continue
    const projectId = parseOxlycLocalAssetUrl(result.url)?.projectId
    if (projectId) {
      cleanupProjectIds.add(projectId)
      checks.push({ url: result.url, kind: result.type, projectId })
      added[result.url] = { status: 'pending' }
    } else { added[result.url] = { status: 'failed' }; failed += 1 }
  }
  const count = Object.keys(added).length
  if (count) useCanvasPerformanceStore.setState({ entries: { ...state.entries, ...added }, failed: state.failed + failed, total: state.total + count })
  scheduleChecks()
}
export async function setCanvasPerformanceMode(enabled: boolean): Promise<void> {
  setCanvasMediaPerformanceMode(enabled)
  if (enabled === useCanvasPerformanceStore.getState().enabled) return
  const previousProjects = [...cleanupProjectIds]
  cleanupProjectIds.clear()
  epoch += 1
  jobs.length = 0
  checks.length = 0
  if (wake) clearTimeout(wake)
  wake = undefined
  // Entries revalidate against disk on each activation; deleting cache never leaves stale URLs.
  useCanvasPerformanceStore.setState({ enabled, entries: {}, completed: 0, cached: 0, checking: 0, failed: 0, total: 0 })
  if (enabled) { enqueueProject(); return }
  const api = getDesktopBridge()?.previewCache
  if (!api) return
  for (const projectId of previousProjects) {
    if (!(await api.info(projectId)).retainOnDisable) await api.clear(projectId)
  }
}

/** Drop project-local preview work while preserving the user's mode and disk cache.
 * In-flight IPC may finish on disk, but its old epoch cannot repopulate this UI. */
export function releaseCanvasPreviewResources(): void {
  epoch += 1
  jobs.length = 0
  checks.length = 0
  if (wake) clearTimeout(wake)
  wake = undefined
  blockedUntil = 0
  pointerHeld = false
  useCanvasPerformanceStore.setState({ entries: {}, completed: 0, cached: 0, checking: 0, failed: 0, total: 0 })
  releaseCanvasMediaResources()
}
export function installCanvasPreviewScheduler(): () => void {
  const activity = () => { blockedUntil = Date.now() + 1000 }
  const down = () => { pointerHeld = true; activity() }
  const up = () => { pointerHeld = false; activity() }
  const cancel = () => { pointerHeld = false }
  window.addEventListener('pointerdown', down, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  window.addEventListener('blur', cancel)
  window.addEventListener('wheel', activity, { capture: true, passive: true })
  window.addEventListener('keydown', activity, true)
  const unsubscribe = useGenerationCanvasStore.subscribe((state, previous) => {
    // A progress tick cannot introduce media; avoid a full project scan per poll.
    if (state.nodes !== previous.nodes && state.transientProgressRevision === previous.transientProgressRevision) enqueueProject()
  })
  enqueueProject()
  return () => {
    unsubscribe()
    window.removeEventListener('pointerdown', down, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', up, true)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('wheel', activity, true)
    window.removeEventListener('keydown', activity, true)
  }
}
