import { getDesktopBridge } from '../../desktop/bridge'
import type { SceneBlockingBridge, SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { applyBlockingReference, canvasShotUsage, hasReadyShotDiagramReference } from '../../../electron/shared/blockingShot'
import type { ShotDiagramEdge } from '../../../electron/shared/shotBlockingAssetEdges'
import { sameScene } from '../../../electron/shared/blockingShotOrder'
import { videoScene } from '../../../electron/shared/drama/sceneCanvasLinks'
import { getLibrarySession } from '../dramaAssets/librarySession'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useProjectSaveStatus } from '../project/projectSaveStatus'
import { isWorkbenchProjectPersistenceReady } from '../project/workbenchProjectSession'
import type { GenerationCanvasNode } from './model/generationCanvasTypes'
import { clearShotBlockingBadges, publishShotBlockingBadges, shotBlockingBadge, type ShotBlockingBadge } from './nodes/shotBlockingBadgeStore'
import { useGenerationCanvasStore } from './store/generationCanvasStore'

type Nodes = readonly GenerationCanvasNode[]
type Scope = { snapshot?: SceneBlockingSnapshot; inspected?: boolean; applied?: Nodes; edges?: readonly ShotDiagramEdge[] }

function changedSceneSources(before: Nodes, after: Nodes) {
  // Canvas titles/video slate titles route legacy scenes. Text nodes can be the source script.
  const relevant = (node: GenerationCanvasNode) => node.kind === 'text' || !!videoScene(node)
  const previous = before.filter(relevant), next = after.filter(relevant)
  if (previous.length !== next.length) return true
  return next.some((node, i) => {
    const old = previous[i]
    return old !== node && (old.id !== node.id || old.kind !== node.kind || videoScene(old) !== videoScene(node) ||
      node.kind === 'text' && (old.title !== node.title || old.prompt !== node.prompt || old.result !== node.result))
  })
}

export function startShotReferenceSync(projectId: string, api: SceneBlockingBridge,
  ready = () => isWorkbenchProjectPersistenceReady(projectId)) {
  const scopes = new Map<string, Scope>()
  const observed = new Map<string, { name: string; nodes: Nodes }>()
  let stopped = false, initialized = false, routingChanged = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule(delay = 40) {
    if (!stopped && timer === undefined) timer = setTimeout(sweep, delay)
  }
  function invalidate() {
    scopes.clear()
    schedule()
  }
  function sweep() {
    timer = undefined
    if (stopped) return
    const project = useProjectCanvasStore.getState()
    if (project.projectId !== projectId || !ready()) { schedule(350); return }
    const store = useGenerationCanvasStore.getState()
    const editor = typeof document === 'undefined' ? null : document.activeElement?.closest('textarea,[contenteditable="true"]')
    const editing = !!editor?.closest('[data-node-id],[data-expanded-node-prompt]')
    for (const canvas of project.canvases) {
      const active = project.activeCanvasId === canvas.id
      const nodes = active ? store.nodes : canvas.snapshot.nodes
      const edges = active ? store.edges : canvas.snapshot.edges
      const before = observed.get(canvas.id)
      if ((!before && initialized) || (before && (before.name !== canvas.name || (before.nodes !== nodes && changedSceneSources(before.nodes, nodes))))) {
        routingChanged = true
        scopes.delete(canvas.id)
        clearShotBlockingBadges(projectId, canvas.id)
      }
      observed.set(canvas.id, { name: canvas.name, nodes })
      if (active && editing) continue
      let scope = scopes.get(canvas.id)
      if (scope?.applied === nodes && scope.edges === edges) continue
      if (!nodes.some(node => node.kind === 'video')) { clearShotBlockingBadges(projectId, canvas.id); continue }
      if (!scope) { scope = {}; scopes.set(canvas.id, scope) }
      if (!scope.snapshot) {
        if (scope.inspected) continue
        scope.inspected = true
        const request = scope
        void (api.inspectForShot ?? api.inspect)({ projectId, canvasId: canvas.id }).then(snapshot => {
          if (stopped || scopes.get(canvas.id) !== request) return
          request.snapshot = snapshot
          schedule()
        }).catch(error => {
          if (!stopped && scopes.get(canvas.id) === request) {
            clearShotBlockingBadges(projectId, canvas.id)
            console.error('[scene-blocking] Could not sync shot references', error)
          }
        })
        continue
      }
      scope.applied = nodes
      scope.edges = edges
      const snapshot = scope.snapshot
      const badges = new Map<string, ShotBlockingBadge | null>()
      const updates = nodes.flatMap(node => {
        if (node.kind !== 'video') return []
        const usage = canvasShotUsage(node, nodes, snapshot)
        if (node.meta?.projectReferenceProxy || node.meta?.classificationMirrorOf) {
          badges.set(node.id, null)
        } else if (!sameScene(node, snapshot.sceneId ?? undefined)) {
          badges.set(node.id, { opening: '', closing: '', action: '本镜站位图', detail: '本镜与画布关联的场次不同，可单独绘制本镜站位图。' })
        } else {
          badges.set(node.id, shotBlockingBadge(usage.endpoints.start, usage.endpoints.end, snapshot))
        }
        if (node.locked || !node.prompt?.trim()) return []
        const prompt = applyBlockingReference(node.prompt, hasReadyShotDiagramReference(node, nodes, edges) ? '' : usage.cue)
        return node.prompt === prompt ? [] : [{ nodeId: node.id, patch: { prompt } }]
      })
      publishShotBlockingBadges(projectId, canvas.id, badges)
      if (!updates.length) continue
      if (active) store.updateNodes(updates, { undo: false })
      else {
        const patches = new Map(updates.map(u => [u.nodeId, u.patch.prompt]))
        useProjectCanvasStore.setState(state => ({ canvases: state.canvases.map(entry => entry.id !== canvas.id ? entry : {
          ...entry, updatedAt: Date.now(), snapshot: { ...entry.snapshot, nodes: entry.snapshot.nodes.map(node =>
            patches.has(node.id) ? { ...node, prompt: patches.get(node.id)! } : node) },
        }) }))
        store.commitPersistedChange()
      }
    }
    const existing = new Set(project.canvases.map(canvas => canvas.id))
    for (const id of observed.keys()) if (!existing.has(id)) {
      observed.delete(id); scopes.delete(id); clearShotBlockingBadges(projectId, id); routingChanged = true
    }
    initialized = true
  }
  const offBoard = api.onChanged(change => { if (change.projectId === projectId) invalidate() })
  const offNodes = useGenerationCanvasStore.subscribe((next, prev) => {
    if ((next.nodes !== prev.nodes || next.edges !== prev.edges) && next.transientProgressRevision === prev.transientProgressRevision) schedule()
  })
  const offCanvases = useProjectCanvasStore.subscribe((next, prev) => {
    if (next.canvases !== prev.canvases || next.activeCanvasId !== prev.activeCanvasId || next.projectId !== prev.projectId) schedule()
  })
  const offSave = useProjectSaveStatus.subscribe(state => {
    if (state.projectId === projectId && state.phase === 'saved' && routingChanged) { routingChanged = false; invalidate() }
  })
  const session = getLibrarySession(projectId)
  let library = session.snapshot().document
  const offLibrary = session.subscribe(() => {
    const next = session.snapshot().document
    if (library?.importedScript !== next?.importedScript || library?.skillSource?.script !== next?.skillSource?.script ||
      JSON.stringify(library?.sceneCanvases) !== JSON.stringify(next?.sceneCanvases) ||
      JSON.stringify(library?.library.scenes) !== JSON.stringify(next?.library.scenes)) invalidate()
    library = next
  })
  const offWindow = getDesktopBridge()?.dramaAssets?.onLibraryWindowChanged?.(invalidate)
  const blurred = () => schedule()
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', invalidate)
    window.addEventListener('focusout', blurred)
  }
  schedule(0)
  return () => {
    stopped = true
    clearShotBlockingBadges(projectId)
    clearTimeout(timer)
    offBoard(); offNodes(); offCanvases(); offSave(); offLibrary(); offWindow?.()
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', invalidate)
      window.removeEventListener('focusout', blurred)
    }
  }
}
