import { useProjectCanvasStore as projects } from '../../project/projectCanvasStore'
import { canvasNodesById } from '../model/canvasNodesById'
import { generationMediaResults } from '../model/generationResults'
import { useGenerationCanvasStore as canvas } from './generationCanvasStore'

export type NewNodeNotice = { elapsed: number }
type SceneNotices = {
  ids: ReadonlySet<string>
  pending: Map<string, NewNodeNotice>
}

// Keep only unseen time for this open project. Camera changes, category changes
// and virtualization can unmount the entire card. No timers live in this store.
const scenes = new Map<string, SceneNotices>()
const empty: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()
let clients = 0
let release: (() => void) | undefined

export function subscribeToNewNodes(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notify() {
  for (const listener of listeners) listener()
}

function publish(id: string, scene: SceneNotices) {
  if (scene.pending.size) {
    scene.ids = new Set(scene.pending.keys())
    scenes.set(id, scene)
  } else scenes.delete(id)
  notify()
}

function record(scene: SceneNotices, ids: readonly string[]) {
  for (const id of ids) {
    if (!scene.pending.has(id)) scene.pending.set(id, { elapsed: 0 })
  }
}

function forScene(id: string): SceneNotices {
  return scenes.get(id) ?? { pending: new Map(), ids: empty }
}

export function newNodeIds(projectId: string, canvasId: string) {
  if (projects.getState().projectId !== projectId) return empty
  return scenes.get(canvasId)?.ids ?? empty
}

export function getNewNodeNotice(projectId: string, canvasId: string, id: string) {
  if (projects.getState().projectId !== projectId) return
  return scenes.get(canvasId)?.pending.get(id)
}

export function finishNewNodes(projectId: string, canvasId: string, completed: Map<string, NewNodeNotice>) {
  const scene = scenes.get(canvasId)
  if (!scene || projects.getState().projectId !== projectId) return
  const before = scene.pending.size
  for (const [id, notice] of completed) {
    if (scene.pending.get(id) === notice) scene.pending.delete(id)
  }
  if (before !== scene.pending.size) publish(canvasId, scene)
}

// One subscription for the workspace, also used by standalone canvas windows.
// Store notifications are synchronous: React may coalesce several insertions
// and a media completion before it paints even one frame.
export function trackNodeCreations() {
  if (++clients === 1) release = connect()
  return () => {
    if (--clients) return
    release?.()
    release = undefined
    scenes.clear()
  }
}

function connect() {
  const offProject = projects.subscribe((state, before) => {
    if (state.projectId !== before.projectId) {
      scenes.clear()
      notify()
      return
    }
    if (scenes.size && state.canvases !== before.canvases) {
      const live = new Map(state.canvases.map((entry) => [entry.id, entry]))
      for (const key of scenes.keys()) {
        if (key === state.activeCanvasId) continue
        const entry = live.get(key)
        if (!entry) {
          scenes.delete(key)
          continue
        }
        const prior = before.canvases.find((item) => item.id === key)?.snapshot.nodes
        if (prior && entry.snapshot.nodes.length < prior.length) {
          const scene = scenes.get(key)!
          const nodes = canvasNodesById(entry.snapshot.nodes)
          for (const id of scene.pending.keys()) if (!nodes.has(id)) scene.pending.delete(id)
          if (scene.ids.size !== scene.pending.size) publish(key, scene)
        }
      }
    }
    if (state.transientSceneCreations !== before.transientSceneCreations) {
      for (const { canvasId, nodeIds } of state.transientSceneCreations ?? []) {
        const scene = forScene(canvasId)
        record(scene, nodeIds)
        publish(canvasId, scene)
      }
    }
  })
  const offCanvas = canvas.subscribe((state, before) => {
    if (state.nodes === before.nodes) return
    const added =
      state.transientCreatedNodeIds !== before.transientCreatedNodeIds && state.transientCreatedNodeIds?.length
    const key = projects.getState().activeCanvasId
    const pending = scenes.get(key)
    if (
      !added &&
      (!pending ||
        (state.nodes.length >= before.nodes.length &&
          state.persistRevision === before.persistRevision &&
          state.transientHistoryRevision === before.transientHistoryRevision))
    )
      return
    const scene = pending ?? forScene(key)
    if (added) record(scene, state.transientCreatedNodeIds)
    // A real completion has its own celebration. A copied successful card
    // does not, so don't infer delivery from its status alone.
    for (const node of generationMediaResults(state, before)) scene.pending.delete(node.id)
    if (scene.pending.size) {
      const live = canvasNodesById(state.nodes)
      for (const id of scene.pending.keys()) {
        const node = live.get(id)
        if (!node || node.status === 'error' || node.status === 'recoverable') scene.pending.delete(id)
      }
    }
    if (added || scene.ids.size !== scene.pending.size) publish(key, scene)
  })
  return () => {
    offProject()
    offCanvas()
  }
}
