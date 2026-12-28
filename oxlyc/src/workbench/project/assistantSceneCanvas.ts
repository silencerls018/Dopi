import { validCanvasName } from './validCanvasName'
import type { SceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { listSceneCanvasNodes } from './sceneCanvasDirectory'
import { deferredShotVideoIntent, deferredShotVideoReceipt, shotCueWriteBlockReason, shotWriteBlockedReceipt } from '../../../electron/shared/shotCueWriteBlockReason'
import { applyShotBlockingCue, assertBlockingVideo, assertShotBlockingDraft, formatShotBlockingCue, generationModelControls, legacyShotDiagramRefs, shotBlockingDraftKey, shotBlockingDrawingPrompt } from '../../../electron/shared/shotBlockingDraft'
import { hasIntegratedBlocking } from '../../../electron/shared/shotBlockingContinuity'
import { stagedShotBlockingPlan } from '../../../electron/shared/shotBlockingChatPlan'
import { genericShotDrawingTitle, shotDrawingTitle } from '../../../electron/shared/shotBlockingLinks'
import { rejectShotOriginParams,shotPlacementOrigin } from '../../../electron/shared/shotBlockingOrigin'
import { syncShotBlockingMentions } from '../../../electron/shared/shotBlockingMentions'
import { materializeShotBlockingEdges } from '../../../electron/shared/shotBlockingAssetEdges'
import { hasVideoAssetSection, resolveVideoAssetPrompt } from './videoAssetPrompts'
import type { VideoCatalogAsset } from './videoAssetCatalog'
import { createGenerationNode, excludeTransferredNodes } from '../generationCanvas/model/graphOps'
import { inheritVideoDurationFromTitle } from '../generationCanvas/nodes/videoDurationFromTitle'
import { nextShotIndex } from '../../../electron/shared/canvasNodeDefaults'
import type { GenerationCanvasSnapshot, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { mergeGenerationResultHistory } from '../generationCanvas/model/generationResultHistory'
import { resolveGroupInsertionDelta } from '../generationCanvas/store/resolveInsertionPosition'
import { canvasDraftAnchor, layoutCanvasDrafts, resolveCanvasDraft } from '../generationCanvas/store/layoutCanvasDrafts'
import { createDefaultGenerationCanvasSnapshot } from '../generationCanvas/store/generationCanvasDefaults'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { checkpointIncomingSceneTransfer, checkpointSceneTransfer, getHistoryFlags } from '../generationCanvas/events/canvasUndoJournal'
import { useProjectCanvasStore } from './projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from './projectRecordSchema'

// Match zero-padded episode/scene numbers while retaining the actual name on disk.
function sceneKey(value: string) {
  const episode = /^第\s*(\d+)\s*集$/u.exec(value.normalize('NFKC'))
  if (episode) return '第' + episode[1].replace(/^0+(?=\d)/, '') + '集'
  return /^\d+(?:-\d+)+$/.test(value) ? value.replace(/\b0+(?=\d)/g, '') : value.toLowerCase()
}

export function findScene(entries: ProjectGenerationCanvasEntry[], name: string) {
  const byId = entries.find(entry => entry.id === name)
  if (byId) return byId
  const exact = entries.filter(entry => entry.name === name)
  const key = sceneKey(name)
  const matches = exact.length ? exact : entries.filter(entry => sceneKey(entry.name) === key)
  if (matches.length > 1) throw new Error('该场次名称有多个匹配，请用 list 返回的画布 ID 指定。')
  return matches[0]
}

export function newScene(name: string): ProjectGenerationCanvasEntry {
  if (!validCanvasName(name))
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
export function applyAssistantSceneRequest(projectId: string, expectedCanvasId: unknown, request: SceneCanvasRequest, assets: readonly VideoCatalogAsset[] = [],
  blockingResults?: ReadonlyMap<string, GenerationNodeResult>,openingModel?:{modelKey:string;vendor:string},
  background?: { canvases: ProjectGenerationCanvasEntry[]; update: (canvases: ProjectGenerationCanvasEntry[]) => void }) {
  const state = background ? { projectId, activeCanvasId: '', canvases: background.canvases } : useProjectCanvasStore.getState()
  const store = useGenerationCanvasStore.getState()
  const source = state.canvases.find(entry => entry.id === expectedCanvasId)
  if (!source || !projectId || projectId !== state.projectId || (!background && !store.isReady))
    throw new Error('项目或当前场次已切换，请在目标项目重试。')
  const snapshotOf = (entry: ProjectGenerationCanvasEntry) => entry.id === state.activeCanvasId ? store.readDocumentSnapshot() : entry.snapshot
  const sourceSnapshot = snapshotOf(source)
  const match = request.scene ? findScene(state.canvases, request.scene) : undefined
  if (request.action === 'list') {
    const offset = request.offset ?? 0
    if (request.scene && !match) throw new Error('项目内未找到该场次')
    if (request.afterScene && request.scene) throw new Error('afterScene 用于场次列表，读取单场节点时请只传 scene。')
    const canvases = state.canvases.map(canvas => canvas.id === state.activeCanvasId
      ? { ...canvas, snapshot: canvas.id === source.id ? sourceSnapshot : snapshotOf(canvas) } : canvas)
    if (match) {
      const target = canvases.find(canvas => canvas.id === match.id)!
      const entries = listSceneCanvasNodes(canvases, target, offset)
      return { activeCanvasId: source.id, scene: match.name, canvasId: match.id, entries,
        nextOffset: offset + entries.length < target.snapshot.nodes.length ? offset + entries.length : null }
    }
    const after = request.afterScene ? findScene(state.canvases, request.afterScene) : undefined
    if (request.afterScene && !after) throw new Error('项目内未找到起始场次，请核对侧栏名称或画布 ID。')
    const start = after ? state.canvases.indexOf(after) + 1 : 0
    const entries = canvases.slice(start + offset, start + offset + 100).map((canvas, index) => ({
      id: canvas.id, name: canvas.name, nodeCount: canvas.snapshot.nodes.length, sidebarPosition: start + offset + index + 1,
    }))
    return { activeCanvasId: source.id, entries,
      nextOffset: start + offset + entries.length < canvases.length ? offset + entries.length : null }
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
  const newDraftIds = new Set<string>()
  let shot = nextShotIndex(nodes)
  let corrected = false
  const deferredVideoSync: ReturnType<typeof deferredShotVideoReceipt>[] = []
  for (const draft of request.drafts ?? []) {
    const videoId = draft.blockingForVideoNodeId
    let deferred: { video: typeof nodes[number]; reason: NonNullable<ReturnType<typeof shotCueWriteBlockReason>> } | undefined
    rejectShotOriginParams(draft.params)
    if (videoId) {
      if (!match) throw new Error('逐镜站位图必须放入视频节点所属的已有画布')
      assertBlockingVideo(originalDestination.nodes, videoId)
      if (draft.shotBlockingCue) {
        const index = nodes.findIndex(node => node.id === videoId)
        const video = nodes[index]
        const previousLine = typeof video.meta?.shotBlockingCueLine === 'string' ? video.meta.shotBlockingCueLine : undefined
        const line = formatShotBlockingCue(draft.shotBlockingCue)
        const reason = shotCueWriteBlockReason(video)
        const prompt = reason ? video.prompt : applyShotBlockingCue(video.prompt ?? '', draft.shotBlockingCue, previousLine, video.meta?.shotBlockingContinuity)
        if (reason) {
          const present = video.prompt?.includes(line) || hasIntegratedBlocking(video.prompt ?? '', video.meta?.shotBlockingContinuity)
          if (line !== previousLine || !present || video.meta?.shotBlockingReferenceMentions !== true) deferred = { video, reason }
        } else if (prompt !== video.prompt || line !== previousLine || video.meta?.shotBlockingReferenceMentions!==true) {
          const oldRefs = legacyShotDiagramRefs(video.prompt ?? '')
          const previousRefs = Array.isArray(video.meta?.shotBlockingDiagramRefs) ? video.meta.shotBlockingDiagramRefs : []
          nodes[index] = { ...video, prompt, meta: { ...video.meta, shotBlockingCueLine: line, shotBlockingReferenceMentions:true,
            ...(oldRefs.length && { shotBlockingDiagramRefs: [...new Set([...previousRefs, ...oldRefs])] }) } }
          corrected = true
        }
      }
    }
    const key = videoId ? shotBlockingDraftKey(videoId) : draft.key
    const origin = videoId ? shotPlacementOrigin(nodes,videoId,draft.newBlockingSpace) : {}
    if (!videoId && key.startsWith('shot-blocking:')) throw new Error('逐镜站位草稿必须指定 blockingForVideoNodeId')
    const params = videoId && draft.params ? generationModelControls(draft.params, true) : draft.params
    let id = byKey.get(key)
    const existingImage = id && videoId ? nodes.find(n=>n.id===id) : undefined
    const drawingPrompt = videoId && draft.shotBlockingCue ? shotBlockingDrawingPrompt(draft.prompt, draft.shotBlockingCue, existingImage) : draft.prompt
    const saved = existingImage?.meta
    const useDefault = videoId && openingModel && !draft.modelKey && !saved?.modelKey && !existingImage?.result &&
      !existingImage?.locked && !['running','queued','recoverable'].includes(existingImage?.status ?? '') &&
      !saved?.blockingBaseImageNodeId && !saved?.shotBlockingPending && !saved?.shotBlockingReuse
    const modelKey = useDefault ? openingModel.modelKey : draft.modelKey
    const vendor = draft.vendor ?? (videoId && openingModel && modelKey===openingModel.modelKey ? openingModel.vendor : undefined)
    const model = { ...(modelKey && {modelKey}), ...(vendor && {modelVendor:vendor,vendor,modelAlias:modelKey}) }
    const kind = draft.kind || 'video'
    if (id) {
      const index = nodes.findIndex(n => n.id === id)
      const existing = nodes[index]
      if (videoId) {
        assertShotBlockingDraft(nodes, id, videoId)
        const sealed = existing.locked || existing.result || ['queued','running','recoverable'].includes(existing.status ?? '')
        const cueChanged = !sealed && !!draft.shotBlockingCue && JSON.stringify(draft.shotBlockingCue) !== JSON.stringify(existing.meta?.shotBlockingCue)
        const changed = Object.keys(origin).length > 0 || existing.prompt !== drawingPrompt || cueChanged || (!!modelKey && modelKey !== existing.meta?.modelKey)
          || (!!vendor && vendor !== (existing.meta?.modelVendor ?? existing.meta?.vendor))
          || Object.entries(params ?? {}).some(([name, value]) => existing.meta?.[name] !== value)
          || (draft.references && JSON.stringify(draft.references) !== JSON.stringify(existing.references ?? []))
        if (changed) {
          const blocked = shotWriteBlockedReceipt(existing, target.id, target.name, videoId)
          if (blocked) return blocked
          if (sealed)
            throw new Error('该镜站位图已出图、锁定或有未完成任务；请核对现有节点后再更改。')
          const title = existing.meta?.canvasTitleOverride || !genericShotDrawingTitle(existing.title) ? existing.title : draft.title
          nodes[index] = { ...existing, prompt: drawingPrompt, title, references: draft.references ?? existing.references,
            meta: { ...existing.meta, ...origin, ...params, ...model, ...(draft.shotBlockingCue && { shotBlockingCue: draft.shotBlockingCue }) } }
          corrected = true
        }
      }
      if (existing?.kind !== kind) throw new Error('场内草稿键已被其他类型使用：' + draft.key)
      if (draft.blocking) {
        if (existing.meta?.sceneBlockingSceneId !== draft.blocking.sceneId || existing.meta.sceneBlockingSlot !== draft.blocking.slot)
          throw new Error('该节点不属于当前站位方案，请核对场次和站位：' + draft.key)
        if (existing.prompt !== draft.prompt) {
          if (existing.locked || ['queued','running','recoverable'].includes(existing.status || ''))
            throw new Error('站位节点已锁定或有待完成任务，请保留现有结果并稍后更新：' + existing.title)
          const history = existing.history || []
          nodes[index] = { ...existing, prompt:draft.prompt, title:draft.title, result:undefined, status:'idle', error:undefined,
            meta: { ...existing.meta, sceneBlockingPlanPrompt: draft.prompt },
            history:existing.result && !history.some(r => r.id === existing.result!.id) ? [...history, existing.result] : history }
          corrected = true
        }
      }
    }
    if (!id) {
      id = 'node-' + crypto.randomUUID()
      const source = videoId && nodes.find(existing => existing.id === videoId)
      const title = source ? shotDrawingTitle(source, draft.title) : draft.title
      const node = createGenerationNode({ id, kind, title, prompt: drawingPrompt })
      if (source) node.categoryId = source.categoryId ?? 'shots'
      else newDraftIds.add(id)
      const defaults = destination.generationDefaults?.[kind]
      // Dedicated blocking images have their own opening model. Ordinary scene
      // drafts use the same creation defaults as nodes on the active board.
      const supplied = { ...params, ...model }
      const initial = videoId || draft.blocking || defaults || modelKey
        ? { ...(!draft.modelKey ? defaults : {}), ...supplied }
        : resolveCanvasDraft({ kind, prompt: drawingPrompt, meta: supplied }, {}).meta
      const created = { ...node, ...(kind === 'video' ? { categoryId: 'shots', shotIndex: shot++ } : {}), references: draft.references ?? [],
        meta: inheritVideoDurationFromTitle(node, { ...initial, ...origin, sceneDraftKey: key,
          ...(videoId && { blockingForVideoNodeId: videoId, stagingComposition: true, ...(draft.shotBlockingCue && {shotBlockingCue:draft.shotBlockingCue}) }),
          ...(draft.blocking ? { sceneBlockingSceneId: draft.blocking.sceneId, sceneBlockingSlot: draft.blocking.slot,
            sceneBlockingPlanPrompt: draft.prompt } : {}) }, defaults, params) }
      if (source) {
        created.position = layoutCanvasDrafts([created], nodes.filter(n => !newDraftIds.has(n.id)), {
          groups: destination.groups, anchor: canvasDraftAnchor(source), useViewport: false,
        })[0]
      }
      nodes.push(created)
      byKey.set(key, id)
    }
    if (deferred && draft.shotBlockingCue) {
      const index = nodes.findIndex(node => node.id === id), image = nodes[index]
      const previous = image.meta?.shotBlockingDeferredVideoSync
      const intent = deferredShotVideoIntent(deferred.video, previous, draft.shotBlockingCue, true)
      if (JSON.stringify(intent) !== JSON.stringify(previous)) {
        const blocked = shotWriteBlockedReceipt(image, target.id, target.name, deferred.video.id)
        if (blocked) return blocked
        nodes[index] = { ...image, meta: { ...image.meta, shotBlockingDeferredVideoSync: intent } }
        corrected = true
      }
      deferredVideoSync.push(deferredShotVideoReceipt(deferred.video, id, deferred.reason))
    }
    const result = draft.blocking && blockingResults?.get(draft.key)
    if (result) {
      const index = nodes.findIndex(n => n.id === id)
      const existing = nodes[index]
      if (existing.result?.id !== result.id) {
        if (existing.locked || ['queued','running','recoverable'].includes(existing.status || ''))
          throw new Error('站位节点已锁定或正在生成，请稍后重试放入画布。')
        nodes[index] = { ...existing, result, references: draft.references ?? existing.references, status: 'success',
          history: mergeGenerationResultHistory(result, existing.result, existing.history), error: undefined, progress: undefined }
        corrected = true
      }
    }
    placed.add(id)
  }
  for (const [index, node] of nodes.entries()) {
    if (!placed.has(node.id) || node.kind !== 'video' || !node.prompt || !hasVideoAssetSection(node.prompt)) continue
    // Retrying an already placed shot must not rebind or rewrite its current, possibly user-edited text.
    if (node.meta?.sceneDraftKey && !newDraftIds.has(node.id) && !moving.has(node.id)) continue
    const resolved = resolveVideoAssetPrompt({ prompt: node.prompt, bindings: node.meta?.videoAssetBindings,
      pendingChoices: node.meta?.magicReferencePendingChoices, projectId }, assets, target.name, target.id,
      newDraftIds.has(node.id) ? 'draft' : 'strict')
    if (resolved.prompt === node.prompt && (!resolved.meta.verifyVideoCardMentions || node.meta?.verifyVideoCardMentions === true)
      && (!resolved.meta.videoAssetBindings || JSON.stringify(resolved.meta.videoAssetBindings) === JSON.stringify(node.meta?.videoAssetBindings))) continue
    if (node.locked || ['running', 'queued', 'recoverable'].includes(node.status || '')) throw new Error('镜头已锁定或仍在生成，请稍后校对素材：' + node.title)
    nodes[index] = { ...node, prompt: resolved.prompt, meta: { ...node.meta, ...resolved.meta } }
    corrected = true
  }
  const changed = corrected || !match || moving.size > 0 || nodes.length !== destination.nodes.length
  if (changed) {
    // New nodes are appended after transfers. Include attached diagrams too, which
    // are deliberately absent from the assistant's standalone draft receipt.
    const createdIds = nodes.slice(destination.nodes.length).map(node => node.id)
    destination = { ...destination, ...materializeShotBlockingEdges(syncShotBlockingMentions(nodes),destination.edges) }
    if (newDraftIds.size) {
      // Transfers, retries and diagrams already placed beside their videos stay put.
      const drafts = destination.nodes.filter(node => newDraftIds.has(node.id))
      const occupied = destination.nodes.filter(node => !newDraftIds.has(node.id))
      const positions = layoutCanvasDrafts(drafts, occupied, {
        groups: destination.groups, edges: destination.edges, useViewport: !background && target.id === state.activeCanvasId,
      })
      drafts.forEach((node, index) => { node.position = positions[index] })
    }
    const now = Date.now()
    const updated = { ...target, snapshot: destination, updatedAt: now }
    const canvases = state.canvases.map(entry => entry.id === target.id ? updated
      : entry.id === source.id && moving.size ? { ...entry, snapshot: remaining, updatedAt: now } : entry)
    const next = match ? canvases : [...canvases, updated]
    if (background) background.update(next)
    else useProjectCanvasStore.setState({
      canvases: next,
      ...(target.id !== state.activeCanvasId && createdIds.length && {
        transientSceneCreations: [{ canvasId: target.id, nodeIds: createdIds }],
      }),
    })
    if (!background && target.id === state.activeCanvasId) {
      if (moving.size) {
        checkpointIncomingSceneTransfer(originalDestination, destination)
        useGenerationCanvasStore.setState({
          nodes: destination.nodes, edges: destination.edges, groups: destination.groups, ...getHistoryFlags(),
          ...(createdIds.length && { transientCreatedNodeIds: createdIds }),
        })
        store.commitPersistedChange()
      } else store.applyExternalGraph(destination)
    } else if (!background && source.id === state.activeCanvasId && moving.size) {
      // A canvas-local undo cannot reverse a two-document transfer. Checkpoint the source
      // without clearing its viewport, selections on surviving nodes, or unrelated live tasks.
      checkpointSceneTransfer(remaining, moving, movedGroups)
      useGenerationCanvasStore.setState({ nodes: remaining.nodes, edges: remaining.edges, groups: remaining.groups,
        selectedNodeIds: store.selectedNodeIds.filter(id => !moving.has(id)), ...getHistoryFlags(),
        pendingConnectionSourceId: moving.has(store.pendingConnectionSourceId) ? '' : store.pendingConnectionSourceId })
    }
    if (!background && target.id !== state.activeCanvasId) store.commitPersistedChange()
  }
  const planShots = new Set((request.drafts ?? []).flatMap(draft => draft.kind === 'image' && draft.blockingForVideoNodeId && !draft.blockingCueOnly ? [draft.blockingForVideoNodeId] : []))
  const blockingPlan = stagedShotBlockingPlan(nodes, planShots)
  return { scene: target.name, canvasId: target.id, created: !match, changed, placed: [...placed], nodeCount: nodes.length,
    // "placed" also contains transfers and retries. Only fresh drafts belong to this writing task.
    createdNodeIds: [...newDraftIds],
    ...(blockingPlan.length && {blockingPlan}), ...(deferredVideoSync.length && {deferredVideoSync}) }
}
