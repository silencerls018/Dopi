import { getDesktopBridge } from '../../desktop/bridge'
import { SHOT_REFERENCE_BATCH_SIZE, type SceneBlockingBridge, type SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { applyBlockingReference, createCanvasShotLookup } from '../../../electron/shared/blockingShot'
import type { ShotDiagramEdge } from '../../../electron/shared/shotBlockingAssetEdges'
import { sameScene } from '../../../electron/shared/blockingShotOrder'
import { videoScene } from '../../../electron/shared/drama/sceneCanvasLinks'
import { scheduleAfterWindowReturn } from '../common/scheduleAfterWindowReturn'
import { checkForFirstBoardOnReturn } from '../assets/useDramaVideoReferences'
import { getLibrarySession } from '../dramaAssets/librarySession'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useProjectSaveStatus } from '../project/projectSaveStatus'
import { isWorkbenchProjectPersistenceReady } from '../project/workbenchProjectSession'
import type { GenerationCanvasNode } from './model/generationCanvasTypes'
import { clearShotBlockingBadges, publishShotBlockingBadges, shotBlockingBadge, type ShotBlockingBadge } from './nodes/shotBlockingBadgeStore'
import { useGenerationCanvasStore } from './store/generationCanvasStore'

type Nodes = readonly GenerationCanvasNode[]
type Scope = {
  snapshot?: SceneBlockingSnapshot
  version?: string
  requested?: number
  verified?: number
  applied?: Nodes
  edges?: readonly ShotDiagramEdge[]
}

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
  let revision = 0, pendingBatch: number | undefined, emptyProject: number | undefined
  let cancelReturn: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule(delay = 40) {
    if (!stopped && timer === undefined) timer = setTimeout(sweep, delay)
  }
  function invalidate() {
    cancelReturn?.()
    cancelReturn = undefined
    revision++
    schedule()
  }
  function onFocus() {
    if (emptyProject === revision) {
      const token = revision
      if (checkForFirstBoardOnReturn(projectId, () => {
        if (!stopped && token === revision) invalidate()
      })) return
    }
    // Invalidate in-flight reads immediately. Let the window paint before doing any new work.
    revision++
    cancelReturn?.()
    cancelReturn = scheduleAfterWindowReturn(() => { cancelReturn = undefined; schedule(0) })
  }
  async function inspect(requests: Map<string, Scope>, token: number) {
    const current = (id: string, scope: Scope) => !stopped && token === revision && scopes.get(id) === scope
    const fail = (id: string, scope: Scope, error: unknown) => {
      if (!current(id, scope)) return
      scopes.set(id, { requested: token })
      clearShotBlockingBadges(projectId, id)
      console.error('[scene-blocking] Could not sync shot references', error)
    }
    if (!api.inspectForShots) {
      // Older bridges only expose one lookup at a time.
      await Promise.all([...requests].map(async ([canvasId, scope]) => {
        try {
          const snapshot = await (api.inspectForShot ?? api.inspect)({ projectId, canvasId })
          if (!current(canvasId, scope)) return
          scopes.set(canvasId, { snapshot, verified: token })
        } catch (error) { fail(canvasId, scope, error) }
        schedule()
      }))
      return
    }
    pendingBatch = token
    try {
      const canvases = [...requests].map(([canvasId, scope]) => ({ canvasId, knownVersion: scope.version }))
      const response = await api.inspectForShots({ projectId, canvases })
      if (stopped || token !== revision) return
      if (response === null) { emptyProject = token; return }
      const rows = new Map(response.map(row => [row.canvasId, row]))
      for (const [id, scope] of requests) {
        if (!current(id, scope)) continue
        const row = rows.get(id)
        if (!row || 'error' in row) fail(id, scope, row?.error ?? 'Missing canvas status')
        else if (row.snapshot) scopes.set(id, { snapshot: row.snapshot, version: row.version, verified: token })
        else if (scope.snapshot && scope.version === row.version) scope.verified = token
        else fail(id, scope, 'Missing shot snapshot')
      }
    } catch (error) {
      for (const [id, scope] of requests) fail(id, scope, error)
    } finally {
      if (pendingBatch === token) { pendingBatch = undefined; schedule() }
    }
  }
  function sweep() {
    timer = undefined
    if (stopped || cancelReturn) return
    const project = useProjectCanvasStore.getState()
    if (project.projectId !== projectId || !ready()) { schedule(350); return }
    const store = useGenerationCanvasStore.getState()
    const editor = typeof document === 'undefined' ? null : document.activeElement?.closest('textarea,[contenteditable="true"]')
    const editing = !!editor?.closest('[data-node-id],[data-expanded-node-prompt]')
    const requests = new Map<string, Scope>()
    const selected = project.canvases.find(canvas => canvas.id === project.activeCanvasId)
    const ordered = selected && selected !== project.canvases[0]
      ? [selected, ...project.canvases.filter(canvas => canvas !== selected)] : project.canvases
    let applyStart: number | undefined
    for (const canvas of ordered) {
      const active = project.activeCanvasId === canvas.id
      const nodes = active ? store.nodes : canvas.snapshot.nodes
      const edges = active ? store.edges : canvas.snapshot.edges
      const before = observed.get(canvas.id)
      const remapped = emptyProject !== revision && (before
        ? before.name !== canvas.name || (before.nodes !== nodes && changedSceneSources(before.nodes, nodes))
        : initialized)
      if (remapped) {
        routingChanged = true
        scopes.delete(canvas.id)
        clearShotBlockingBadges(projectId, canvas.id)
      }
      observed.set(canvas.id, { name: canvas.name, nodes })
      if (active && editing) continue
      let scope = scopes.get(canvas.id)
      // A single file check covers the whole project. Only changed nodes need a
      // lightweight cleanup of previously generated cues and proxy buttons.
      if (emptyProject === revision) {
        if (!scope?.snapshot && scope?.applied === nodes) continue
        scope = { verified: revision }
        scopes.set(canvas.id, scope)
      }
      if (scope?.verified === revision && scope.applied === nodes && scope.edges === edges) continue
      if (!nodes.some(node => node.kind === 'video')) {
        scopes.delete(canvas.id)
        clearShotBlockingBadges(projectId, canvas.id)
        continue
      }
      if (!scope) { scope = {}; scopes.set(canvas.id, scope) }
      if (scope.verified !== revision) {
        if (scope.requested !== revision && pendingBatch !== revision && requests.size < SHOT_REFERENCE_BATCH_SIZE) {
          scope.requested = revision
          requests.set(canvas.id, scope)
        }
        continue
      }
      // Re-read the live graph on the next pass instead of holding a stale node list across frames.
      if (applyStart !== undefined && performance.now() - applyStart >= 8) { schedule(); continue }
      applyStart ??= performance.now()
      scope.applied = nodes
      scope.edges = edges
      const snapshot = scope.snapshot
      const lookup = snapshot && createCanvasShotLookup(nodes, edges, snapshot)
      const badges = new Map<string, ShotBlockingBadge | null>()
      const updates = nodes.flatMap(node => {
        if (node.kind !== 'video') return []
        const usage = lookup?.usage(node)
        if (node.meta?.projectReferenceProxy || node.meta?.classificationMirrorOf) {
          badges.set(node.id, null)
        } else if (snapshot && !sameScene(node, snapshot.sceneId ?? undefined)) {
          badges.set(node.id, { opening: '', closing: '', action: '本镜站位图', detail: '本镜与画布关联的场次不同，可单独绘制本镜站位图。' })
        } else if (snapshot && usage) {
          badges.set(node.id, shotBlockingBadge(usage.endpoints.start, usage.endpoints.end, snapshot))
        }
        if (node.locked || !node.prompt || (!usage?.cue && !node.prompt.includes('本镜站位（'))) return []
        const prompt = applyBlockingReference(node.prompt, usage?.cue && !lookup?.hasReadyDiagram(node) ? usage.cue : '')
        return node.prompt === prompt ? [] : [{ nodeId: node.id, patch: { prompt } }]
      })
      if (badges.size) publishShotBlockingBadges(projectId, canvas.id, badges)
      else clearShotBlockingBadges(projectId, canvas.id)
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
    if (requests.size) void inspect(requests, revision)
  }
  const offBoard = api.onChanged(change => { if (change.projectId === projectId) invalidate() })
  const offNodes = useGenerationCanvasStore.subscribe((next, prev) => {
    if ((next.nodes !== prev.nodes || next.edges !== prev.edges) && next.transientProgressRevision === prev.transientProgressRevision) schedule()
  })
  const offCanvases = useProjectCanvasStore.subscribe((next, prev) => {
    if (next.canvases !== prev.canvases || next.activeCanvasId !== prev.activeCanvasId || next.projectId !== prev.projectId) schedule()
  })
  const offSave = useProjectSaveStatus.subscribe(state => {
    if (state.projectId === projectId && state.phase === 'saved' && routingChanged) {
      routingChanged = false
      if (emptyProject !== revision) invalidate()
    }
  })
  const session = getLibrarySession(projectId)
  let library = session.snapshot().document
  const offLibrary = session.subscribe(() => {
    const next = session.snapshot().document
    if (emptyProject !== revision && (library?.importedScript !== next?.importedScript || library?.skillSource?.script !== next?.skillSource?.script ||
      JSON.stringify(library?.sceneCanvases) !== JSON.stringify(next?.sceneCanvases) ||
      JSON.stringify(library?.library.scenes) !== JSON.stringify(next?.library.scenes))) invalidate()
    library = next
  })
  const offWindow = getDesktopBridge()?.dramaAssets?.onLibraryWindowChanged?.(() => {
    if (emptyProject !== revision) invalidate()
  })
  const blurred = () => schedule()
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus)
    window.addEventListener('focusout', blurred)
  }
  schedule(0)
  return () => {
    stopped = true
    cancelReturn?.()
    clearShotBlockingBadges(projectId)
    clearTimeout(timer)
    offBoard(); offNodes(); offCanvases(); offSave(); offLibrary(); offWindow?.()
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('focusout', blurred)
    }
  }
}
