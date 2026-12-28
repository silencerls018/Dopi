import { produce } from 'immer'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity'
import { getActiveWorkbenchProjectId } from '../../project/workbenchProjectSession'
import { readLocalProject, saveLocalProject } from '../../project/projectRepository'
import type { GenerationCanvasNode, GenerationCanvasSnapshot, GenerationNodeResult, GenerationNodeStatus } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { completeNodeRun, updateRunProgress, updateRunStatus } from '../store/nodeRunUpdates'
import { elevenTrackDrafts } from '../store/elevenTrackDrafts'
import { createGenerationNode } from '../model/graphOps'
import { createNodeId } from '../store/canvasIds'
import type { NodeProgressInput } from '../store/runRecordHelpers'
import { updateShotBlockingResultMentions } from '../store/shotBlockingResultMentions'

export function captureGenerationOrigin(nodeTitle: string) {
  const state = useProjectCanvasStore.getState()
  const scene = state.canvases.find(entry => entry.id === state.activeCanvasId) ?? getActiveProjectCanvasIdentity()
  return { projectId: state.projectId || getActiveWorkbenchProjectId() || '', canvasId: state.activeCanvasId, sceneName: scene?.name, nodeTitle }
}
export type GenerationOrigin = ReturnType<typeof captureGenerationOrigin>

export function isOriginActive(origin: GenerationOrigin): boolean {
  const state = useProjectCanvasStore.getState()
  return origin.projectId === (state.projectId || getActiveWorkbenchProjectId() || '') && origin.canvasId === state.activeCanvasId
}

function storedProjectCanvas(origin: GenerationOrigin) {
  const project = readLocalProject(origin.projectId)
  if (!project) return null
  const payload = project.payload
  const selected = (payload.activeGenerationCanvasId || 'canvas-1-1') === origin.canvasId
  const entry = payload.generationCanvases?.find(item => item.id === origin.canvasId)
  const snapshot = entry?.snapshot ?? (selected ? payload.generationCanvas : null)
  return snapshot ? { project, payload, entry, selected, snapshot } : null
}

export function originDocument(origin: GenerationOrigin): Pick<GenerationCanvasSnapshot, 'nodes' | 'edges'> | undefined {
  if (isOriginActive(origin)) return useGenerationCanvasStore.getState()
  const state = useProjectCanvasStore.getState()
  if (state.projectId === origin.projectId) return state.canvases.find(item => item.id === origin.canvasId)?.snapshot
  return storedProjectCanvas(origin)?.snapshot
}

export function originSiblingCanvases(origin: GenerationOrigin) {
  if (!origin.projectId || !origin.canvasId) return []
  const state = useProjectCanvasStore.getState()
  const sameProject = state.projectId === origin.projectId
  const entries = sameProject ? state.canvases : readLocalProject(origin.projectId)?.payload.generationCanvases
  const live = useGenerationCanvasStore.getState()
  return (entries ?? []).filter(entry => entry.id !== origin.canvasId).map(entry => ({
    id: entry.id,
    nodes: sameProject && live.isReady && entry.id === state.activeCanvasId ? live.nodes : entry.snapshot.nodes,
  }))
}

export function editInactiveCanvas(origin: GenerationOrigin, change: (snapshot: GenerationCanvasSnapshot) => void): void {
  if (isOriginActive(origin)) return
  const state = useProjectCanvasStore.getState()
  if (state.projectId === origin.projectId) {
    const entry = state.canvases.find(item => item.id === origin.canvasId)
    if (!entry) return
    const snapshot = produce(entry.snapshot, change)
    if (snapshot === entry.snapshot) return
    // Inactive runs only edit in place or append fresh siblings (multi-track audio).
    useProjectCanvasStore.setState({
      canvases: state.canvases.map(item => item === entry ? { ...entry, snapshot, updatedAt: Date.now() } : item),
      ...(snapshot.nodes.length > entry.snapshot.nodes.length && {
        transientSceneCreations: [{
          canvasId: entry.id, nodeIds: snapshot.nodes.slice(entry.snapshot.nodes.length).map(node => node.id),
        }],
      }),
    })
    useGenerationCanvasStore.getState().commitPersistedChange()
    return
  }
  const saved = storedProjectCanvas(origin)
  if (!saved) return
  const { project, payload, entry, selected } = saved
  const snapshot = produce(saved.snapshot, change)
  if (snapshot === saved.snapshot) return
  saveLocalProject(project.id, { ...payload,
    ...(selected ? { generationCanvas: snapshot } : {}),
    generationCanvases: payload.generationCanvases?.map(item => item === entry ? { ...item, snapshot, updatedAt: Date.now() } : item),
  })
}

/** Route each write to the original run, using the latest document even after a scene switch. */
export function generationRunTarget(origin: GenerationOrigin, nodeId: string, runId?: string) {
  const owns = (node: GenerationCanvasNode | undefined) => node && node.id === nodeId && node.runs?.[0]?.id === runId
  const active = () => isOriginActive(origin) && owns(useGenerationCanvasStore.getState().nodes.find(node => node.id === nodeId))
  type Change = (node: GenerationCanvasNode, snapshot: GenerationCanvasSnapshot) => void
  const updateStored = (change: Change) => editInactiveCanvas(origin, snapshot => {
    const node = snapshot.nodes.find(item => item.id === nodeId)
    if (node && owns(node)) change(node, snapshot)
  })
  let checkpoint = ''
  return {
    progress(progress: NodeProgressInput) {
      if (active()) useGenerationCanvasStore.getState().setNodeProgress(nodeId, progress)
      else if (progress.taskId && progress.taskId !== checkpoint) updateStored(node => { updateRunProgress(node, progress) })
      if (progress.taskId) checkpoint = progress.taskId
    },
    status(status: GenerationNodeStatus, error?: string) {
      if (active()) useGenerationCanvasStore.getState().setNodeStatus(nodeId, status, error)
      else updateStored((node, draft) => {
        updateRunStatus(node, status, error)
        if (node.kind === 'video') updateShotBlockingResultMentions(draft.nodes, draft.edges, [node])
      })
    },
    complete(result: GenerationNodeResult) {
      if (active()) useGenerationCanvasStore.getState().addNodeResult(nodeId, result)
      else updateStored((node, draft) => {
        completeNodeRun(node, result, draft.nodes, draft.edges)
        if (result.type !== 'audio') return
        for (const input of elevenTrackDrafts(node, result, draft, false)) {
          draft.nodes.push({ ...createGenerationNode({ id: createNodeId('asset'), kind: 'asset' }), ...input, status: 'success' })
        }
      })
    },
    finishDownload(expectedId: string, result: GenerationNodeResult) {
      const patch = { result, status: 'success' as const, error: undefined, progress: undefined }
      if (active()) {
        const store = useGenerationCanvasStore.getState()
        if (store.nodes.find(node => node.id === nodeId)?.result?.id === expectedId) store.updateNode(nodeId, patch)
      } else updateStored((node, draft) => {
        if (node.result?.id !== expectedId) return
        Object.assign(node, patch)
        updateShotBlockingResultMentions(draft.nodes, draft.edges, [node])
      })
    },
  }
}
