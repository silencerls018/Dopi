import type { SceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { hasVideoAssetSection, resolveVideoAssetPrompt } from './videoAssetPrompts'
import type { VideoCatalogAsset } from './videoAssetCatalog'
import { createGenerationNode, excludeTransferredNodes } from '../generationCanvas/model/graphOps'
import { getGenerationNodeFootprintSize } from '../generationCanvas/model/generationNodeKinds'
import { nextShotIndex } from '../generationCanvas/model/shotNumbering'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { resolveGroupInsertionDelta } from '../generationCanvas/store/resolveInsertionPosition'
import { createDefaultGenerationCanvasSnapshot } from '../generationCanvas/store/generationCanvasDefaults'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { checkpointIncomingSceneTransfer, checkpointSceneTransfer, getHistoryFlags } from '../generationCanvas/events/canvasUndoJournal'
import { useProjectCanvasStore } from './projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from './projectRecordSchema'

// Match zero-padded episode/scene numbers while retaining the actual name on disk.
function sceneKey(value: string) {
  return /^\d+(?:-\d+)+$/.test(value) ? value.replace(/\b0+(?=\d)/g, '') : value.toLowerCase()
}

function findScene(entries: ProjectGenerationCanvasEntry[], name: string) {
  const byId = entries.find(entry => entry.id === name)
  if (byId) return byId
  const matches = entries.filter(entry => sceneKey(entry.name) === sceneKey(name))
  if (matches.length > 1) throw new Error('该场次名称有多个匹配，请用 list 返回的画布 ID 指定。')
  return matches[0]
}

function newScene(name: string): ProjectGenerationCanvasEntry {
  if (name.length > 90 || /[<>:"/\\|?*\x00-\x1f]|[. ]$|\s{2}/.test(name)
    || /^(?:canvas-|\.oxlyc$|assets$|exports$|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))/i.test(name))
    throw new Error('请输入有效场次名称，例如 1-3。')
  const now = Date.now()
  return { id: 'canvas-' + crypto.randomUUID(), name, createdAt: now, updatedAt: now, snapshot: createDefaultGenerationCanvasSnapshot() }
}

function transfer(source: GenerationCanvasSnapshot, target: GenerationCanvasSnapshot, ids: Set<string>) {
  const moving = source.nodes.filter(node => ids.has(node.id))
  for (const node of moving) {
    if (node.locked || ['running', 'queued', 'recoverable'].includes(node.status || ''))
      throw new Error('节点已锁定或有待完成任务，暂时无法移动：' + node.title)
  }
  const boundary = source.edges.find(edge => ids.has(edge.source) !== ids.has(edge.target))
  if (boundary) throw new Error('节点间有连线，请将属于同一场的相连节点一起移入：' + boundary.source + ' → ' + boundary.target)
  const edges = source.edges.filter(edge => ids.has(edge.source))
  const targetEdgeIds = new Set(target.edges.map(edge => edge.id))
  if (edges.some(edge => targetEdgeIds.has(edge.id))) throw new Error('目标场次已有同 ID 连线')

  const groups = source.groups ?? []
  const moveGroups = new Set(groups.filter(g => g.nodeIds.length && g.nodeIds.every(id => ids.has(id))).map(g => g.id))
  // A partially moved group stays in the source. Preserve its remaining members and subgroups.
  for (const group of groups) {
    if (moveGroups.has(group.id)) continue
    let parent = group.parentGroupId
    while (parent && moveGroups.delete(parent)) parent = groups.find(g => g.id === parent)?.parentGroupId
  }
  const targetGroups = target.groups ?? []
  if (targetGroups.some(g => moveGroups.has(g.id))) throw new Error('目标场次已有同 ID 分组')
  const delta = resolveGroupInsertionDelta(moving, target.nodes)
  const movedGroups = groups.filter(g => moveGroups.has(g.id)).map(g => ({
    ...g, parentGroupId: g.parentGroupId && moveGroups.has(g.parentGroupId) ? g.parentGroupId : undefined,
    inputLinks: g.inputLinks?.filter(link => ids.has(link.sourceNodeId)),
    outputLinks: g.outputLinks?.filter(link => ids.has(link.targetNodeId)),
    ...(g.frameBounds ? { frameBounds: { ...g.frameBounds, x: g.frameBounds.x + delta.x, y: g.frameBounds.y + delta.y } } : {}),
  }))
  return {
    source: excludeTransferredNodes(source, ids, moveGroups), moveGroups,
    target: { ...target, nodes: [...target.nodes, ...moving.map(n => ({ ...n,
      groupId: n.groupId && moveGroups.has(n.groupId) ? n.groupId : undefined,
      position: { x: n.position.x + delta.x, y: n.position.y + delta.y },
    }))], edges: [...target.edges, ...edges.map(e => e.viaGroupId && !moveGroups.has(e.viaGroupId) ? { ...e, viaGroupId: undefined } : e)],
      groups: [...targetGroups, ...movedGroups] },
  }
}

/** One synchronous project edit. Neither canvas selection nor the assistant's session binding changes. */
export function applyAssistantSceneRequest(projectId: string, expectedCanvasId: unknown, request: SceneCanvasRequest, assets: readonly VideoCatalogAsset[] = []) {
  const state = useProjectCanvasStore.getState()
  const store = useGenerationCanvasStore.getState()
  const source = state.canvases.find(entry => entry.id === expectedCanvasId)
  if (!source || !projectId || projectId !== state.projectId || !store.isReady)
    throw new Error('项目或当前场次已切换，请在目标项目重试。')
  const snapshotOf = (entry: ProjectGenerationCanvasEntry) => entry.id === state.activeCanvasId ? store.readDocumentSnapshot() : entry.snapshot
  const sourceSnapshot = snapshotOf(source)
  const match = request.scene ? findScene(state.canvases, request.scene) : undefined
  if (request.action === 'list') {
    const offset = request.offset ?? 0
    if (request.scene && !match) throw new Error('项目内未找到该场次')
    const entries = match ? snapshotOf(match).nodes
      : state.canvases
    const page = entries.slice(offset, offset + 100)
    return { activeCanvasId: source.id, ...(match ? { scene: match.name, canvasId: match.id } : {}),
      entries: page.map(item => 'snapshot' in item
        ? { id: item.id, name: item.name, nodeCount: snapshotOf(item).nodes.length }
        : { id: item.id, title: item.title, kind: item.kind }),
      nextOffset: offset + page.length < entries.length ? offset + page.length : null }
  }

  const target = match || newScene(request.scene)
  const same = target.id === source.id
  let destination = same ? sourceSnapshot : snapshotOf(target)
  const originalDestination = destination
  let remaining = sourceSnapshot
  let movedGroups = new Set<string>()
  const currentIds = new Set(sourceSnapshot.nodes.map(n => n.id))
  const placed = new Set(request.nodeIds)
  const destinationIds = new Set(destination.nodes.map(n => n.id))
  const moving = new Set<string>()
  for (const id of placed) {
    if (destinationIds.has(id)) {
      if (!same && currentIds.has(id)) throw new Error('两张画布上有同 ID 节点，无法确定归属：' + id)
    } else if (currentIds.has(id)) moving.add(id)
    else throw new Error('在当前场次和目标场次均未找到节点：' + id)
  }
  if (moving.size) {
    const next = transfer(sourceSnapshot, destination, moving)
    remaining = next.source
    movedGroups = next.moveGroups
    destination = next.target
  }
  const nodes = [...destination.nodes]
  const byKey = new Map(nodes.filter(n => n.meta?.sceneDraftKey).map(n => [n.meta!.sceneDraftKey, n.id]))
  let y = nodes.reduce((bottom, node) => Math.max(bottom, node.position.y + getGenerationNodeFootprintSize(node.kind, node.size, node).height), 0) + 60
  let shot = nextShotIndex(nodes)
  for (const draft of request.drafts ?? []) {
    let id = byKey.get(draft.key)
    if (!id) {
      id = 'node-' + crypto.randomUUID()
      const node = createGenerationNode({ id, kind: 'video', title: draft.title, prompt: draft.prompt, x: 120, y })
      nodes.push({ ...node, categoryId: 'shots', shotIndex: shot++, references: draft.references ?? [],
        meta: { ...(!draft.modelKey ? destination.generationDefaults?.video : {}), ...draft.params,
          ...(draft.modelKey ? { modelKey: draft.modelKey } : {}), sceneDraftKey: draft.key } })
      y += getGenerationNodeFootprintSize(node.kind, node.size, node).height + 60
      byKey.set(draft.key, id)
    }
    placed.add(id)
  }
  let corrected = false
  for (const [index, node] of nodes.entries()) {
    if (!assets.length || !placed.has(node.id) || node.kind !== 'video' || !node.prompt || !hasVideoAssetSection(node.prompt)) continue
    const resolved = resolveVideoAssetPrompt({ prompt: node.prompt, bindings: node.meta?.videoAssetBindings }, assets, target.name, target.id)
    if (resolved.prompt === node.prompt && JSON.stringify(resolved.meta.videoAssetBindings) === JSON.stringify(node.meta?.videoAssetBindings)) continue
    if (node.locked || ['running', 'queued', 'recoverable'].includes(node.status || '')) throw new Error('镜头已锁定或仍在生成，请稍后校对素材：' + node.title)
    nodes[index] = { ...node, prompt: resolved.prompt, meta: { ...node.meta, ...resolved.meta } }
    corrected = true
  }
  const changed = corrected || !match || moving.size > 0 || nodes.length !== destination.nodes.length
  if (changed) {
    destination = { ...destination, nodes }
    const now = Date.now()
    const updated = { ...target, snapshot: destination, updatedAt: now }
    const canvases = state.canvases.map(entry => entry.id === target.id ? updated
      : entry.id === source.id && moving.size ? { ...entry, snapshot: remaining, updatedAt: now } : entry)
    useProjectCanvasStore.setState({ canvases: match ? canvases : [...canvases, updated] })
    if (target.id === state.activeCanvasId) {
      if (moving.size) {
        checkpointIncomingSceneTransfer(originalDestination, destination)
        useGenerationCanvasStore.setState({ nodes: destination.nodes, edges: destination.edges, groups: destination.groups, ...getHistoryFlags() })
        store.commitPersistedChange()
      } else store.applyExternalGraph(destination)
    } else if (source.id === state.activeCanvasId && moving.size) {
      // A canvas-local undo cannot reverse a two-document transfer. Checkpoint the source
      // without clearing its viewport, selections on surviving nodes, or unrelated live tasks.
      checkpointSceneTransfer(remaining, moving, movedGroups)
      useGenerationCanvasStore.setState({ nodes: remaining.nodes, edges: remaining.edges, groups: remaining.groups,
        selectedNodeIds: store.selectedNodeIds.filter(id => !moving.has(id)), ...getHistoryFlags(),
        pendingConnectionSourceId: moving.has(store.pendingConnectionSourceId) ? '' : store.pendingConnectionSourceId })
    }
    if (target.id !== state.activeCanvasId) store.commitPersistedChange()
  }
  return { scene: target.name, canvasId: target.id, created: !match, changed, placed: [...placed], nodeCount: nodes.length }
}
