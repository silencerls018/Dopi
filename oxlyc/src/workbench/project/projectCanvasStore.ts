import { create } from 'zustand'
import { createDefaultGenerationCanvasSnapshot } from '../generationCanvas/store/generationCanvasDefaults'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { emitCanvasGesture } from '../generationCanvas/events/canvasEventEmitter'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import type { ProjectGenerationCanvasEntry, WorkbenchProjectPayload } from './projectRecordSchema'
import { setActiveProjectCanvasIdentity } from './projectCanvasIdentity'
import { materializeShotBlockingEdges } from '../../../electron/shared/shotBlockingAssetEdges'

const DEFAULT_CANVAS_ID = 'canvas-1-1'

type ProjectCanvasState = {
  projectId: string
  activeCanvasId: string
  /** Last canvas actually left in this open project. Never persisted or inferred from chat. */
  previousCanvasId: string | null
  /** Latest background insertions in this open project. Never written into scene entries. */
  transientSceneCreations?: { canvasId: string; nodeIds: string[] }[]
  canvases: ProjectGenerationCanvasEntry[]
  audioAssetNames: Record<string, string>
}

export const useProjectCanvasStore = create<ProjectCanvasState>(() => ({
  projectId: '',
  activeCanvasId: DEFAULT_CANVAS_ID,
  previousCanvasId: null,
  canvases: [],
  audioAssetNames: {},
}))

function currentSnapshot(): GenerationCanvasSnapshot {
  return useGenerationCanvasStore.getState().readDocumentSnapshot()
}

function replaceActiveSnapshot(entries: ProjectGenerationCanvasEntry[], activeId: string): ProjectGenerationCanvasEntry[] {
  const snapshot = currentSnapshot()
  const now = Date.now()
  return entries.map((entry) => entry.id === activeId ? { ...entry, snapshot, updatedAt: now } : entry)
}

export function hydrateProjectCanvases(projectId: string, payload: WorkbenchProjectPayload): GenerationCanvasSnapshot {
  const now = Date.now()
  const stored = payload.generationCanvases?.length
    ? payload.generationCanvases
    : [{ id: DEFAULT_CANVAS_ID, name: '1-1', createdAt: now, updatedAt: now, snapshot: payload.generationCanvas }]
  const persisted = stored.map(entry=>{
    // Legacy documents accept unvalidated rows until their canvas is opened and normalized.
    if (!entry.snapshot.nodes.every(node=>node && typeof node.id==='string' && typeof node.kind==='string') ||
        !entry.snapshot.edges.every(edge=>edge && typeof edge.source==='string' && typeof edge.target==='string')) return entry
    const {nodes,edges}=materializeShotBlockingEdges(entry.snapshot.nodes,entry.snapshot.edges)
    return nodes===entry.snapshot.nodes && edges===entry.snapshot.edges ? entry : {...entry,snapshot:{...entry.snapshot,nodes,edges}}
  })
  const requested = payload.activeGenerationCanvasId
  const active = persisted.find((entry) => entry.id === requested) || persisted[0]
  useProjectCanvasStore.setState({
    projectId, activeCanvasId: active.id, previousCanvasId: null, transientSceneCreations: undefined,
    canvases: persisted, audioAssetNames: payload.audioAssetNames || {},
  })
  setActiveProjectCanvasIdentity({ id: active.id, name: active.name })
  return active.snapshot
}

export function serializeProjectCanvases(): Pick<WorkbenchProjectPayload, 'generationCanvases' | 'activeGenerationCanvasId' | 'audioAssetNames'> {
  const state = useProjectCanvasStore.getState()
  const canvases = replaceActiveSnapshot(state.canvases, state.activeCanvasId)
  useProjectCanvasStore.setState({ canvases })
  return { generationCanvases: canvases, activeGenerationCanvasId: state.activeCanvasId, audioAssetNames: state.audioAssetNames }
}

function restoreCanvas(snapshot: GenerationCanvasSnapshot): void {
  useGenerationCanvasStore.getState().restoreSnapshot(snapshot)
  emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot } }])
  useGenerationCanvasStore.getState().commitPersistedChange()
}

function rewriteValue(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value.includes(from) ? value.split(from).join(to) : value
  if (Array.isArray(value)) return value.map((item) => rewriteValue(item, from, to))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteValue(item, from, to)]))
}

export function rewriteSceneAssetUrls(
  snapshot: GenerationCanvasSnapshot,
  projectId: string,
  oldName: string,
  newName: string,
): GenerationCanvasSnapshot {
  const projectPrefix = `oxlyc-local://asset/${encodeURIComponent(projectId)}/`
  const from = `${projectPrefix}${encodeURIComponent(oldName)}/`
  const to = `${projectPrefix}${encodeURIComponent(newName)}/`
  return rewriteValue(snapshot, from, to) as GenerationCanvasSnapshot
}

export function renameProjectCanvas(canvasId: string, name: string): boolean {
  const nextName = String(name || '').trim()
  const state = useProjectCanvasStore.getState()
  const target = state.canvases.find((entry) => entry.id === canvasId)
  if (!target || !nextName || state.canvases.some((entry) => entry.id !== canvasId && entry.name === nextName)) return false
  const current = replaceActiveSnapshot(state.canvases, state.activeCanvasId)
  const now = Date.now()
  const canvases = current.map((entry) => ({
    ...entry,
    ...(entry.id === canvasId ? { name: nextName, updatedAt: now } : {}),
    snapshot: rewriteSceneAssetUrls(entry.snapshot, state.projectId, target.name, nextName),
  }))
  useProjectCanvasStore.setState({ canvases })
  if (state.activeCanvasId === canvasId) {
    const active = canvases.find((entry) => entry.id === canvasId)!
    setActiveProjectCanvasIdentity({ id: active.id, name: active.name })
    restoreCanvas(active.snapshot)
  }
  useGenerationCanvasStore.getState().commitPersistedChange()
  return true
}

export function deleteProjectCanvas(canvasId: string): boolean {
  return deleteProjectCanvases([canvasId])
}

export function deleteProjectCanvases(canvasIds: string[]): boolean {
  const state = useProjectCanvasStore.getState()
  const ids = new Set(canvasIds)
  if (!ids.size || ids.size >= state.canvases.length || state.canvases.filter(entry => ids.has(entry.id)).length !== ids.size) return false
  const current = replaceActiveSnapshot(state.canvases, state.activeCanvasId)
  const canvases = current.filter((entry) => !ids.has(entry.id))
  if (ids.has(state.activeCanvasId)) {
    const active = canvases[0]
    // The canvas we just left no longer exists. Never silently target a different surviving canvas.
    useProjectCanvasStore.setState({ canvases, activeCanvasId: active.id, previousCanvasId: null })
    setActiveProjectCanvasIdentity({ id: active.id, name: active.name })
    restoreCanvas(active.snapshot)
  } else {
    const previousCanvasId = state.previousCanvasId && ids.has(state.previousCanvasId) ? null : state.previousCanvasId
    useProjectCanvasStore.setState({ canvases, previousCanvasId })
  }
  useGenerationCanvasStore.getState().commitPersistedChange()
  return true
}

export function switchProjectCanvas(canvasId: string): boolean {
  const state = useProjectCanvasStore.getState()
  if (!canvasId || canvasId === state.activeCanvasId) return Boolean(state.canvases.some((entry) => entry.id === canvasId))
  const target = state.canvases.find((entry) => entry.id === canvasId)
  if (!target) return false
  const canvases = replaceActiveSnapshot(state.canvases, state.activeCanvasId)
  useProjectCanvasStore.setState({ activeCanvasId: target.id, previousCanvasId: state.activeCanvasId, canvases })
  setActiveProjectCanvasIdentity({ id: target.id, name: target.name })
  restoreCanvas(target.snapshot)
  return true
}

export function createProjectCanvas(name?: string, sceneSummary?: string): ProjectGenerationCanvasEntry {
  const state = useProjectCanvasStore.getState()
  const canvases = replaceActiveSnapshot(state.canvases, state.activeCanvasId)
  const now = Date.now()
  const summary = sceneSummary?.trim()
  const entry: ProjectGenerationCanvasEntry = {
    id: `canvas-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: String(name || '').trim() || `1-${canvases.length + 1}`,
    ...(summary ? { sceneSummary: summary } : {}),
    createdAt: now,
    updatedAt: now,
    snapshot: createDefaultGenerationCanvasSnapshot(),
  }
  const previousCanvasId = canvases.some(canvas => canvas.id === state.activeCanvasId) ? state.activeCanvasId : null
  useProjectCanvasStore.setState({ activeCanvasId: entry.id, previousCanvasId, canvases: [...canvases, entry] })
  setActiveProjectCanvasIdentity({ id: entry.id, name: entry.name })
  restoreCanvas(entry.snapshot)
  return entry
}

export function releaseProjectCanvases(): void {
  useProjectCanvasStore.setState({
    projectId: '', activeCanvasId: DEFAULT_CANVAS_ID, previousCanvasId: null, transientSceneCreations: undefined,
    canvases: [], audioAssetNames: {},
  })
  setActiveProjectCanvasIdentity(null)
}
