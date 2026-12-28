import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { canvasLayoutMetrics } from '../generationCanvas/store/canvasLayoutMetrics'
import { canvasDraftAnchor, layoutCanvasDrafts } from '../generationCanvas/store/layoutCanvasDrafts'
import { uniqueNodeCanvas } from '../../../electron/shared/canvasNodeLocation'
import { promptNotApplied, VideoAssetReferenceError } from '../../../electron/shared/canvasPromptApply'
import { compactCardCanvasNode } from '../../../electron/shared/drama/canvasCardImage'
import { getActiveWorkbenchProjectId, isWorkbenchProjectPersistenceReady, persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { sceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { applyAssistantSceneRequest } from '../project/assistantSceneCanvas'
import { applyAssistantSceneDeletion, confirmAssistantSceneDeletion } from '../project/assistantSceneDeletion'
import { flushProjectCanvasEvents } from '../generationCanvas/events/canvasEventEmitter'
import { getDesktopBridge } from '../../desktop/bridge'
import i18n from '../../i18n'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { isCrewCanvasDeliveryReady } from '../creation/crewCanvasDeliveryReady'
import { confirmDialog } from '../../design/confirmDialogStore'
import { inspectGenerationDelivery, mergeGenerationDelivery, type CanvasGenerationDelivery } from '../../../electron/shared/canvasGenerationDelivery'
import type { CanvasSnapshot } from '../../../electron/capabilityCore/canvasGraph'
import { normalizeStoreSnapshot } from '../generationCanvas/store/canvasSnapshotNormalizer'
import { sameCanvasValue } from '../generationCanvas/store/canvasGraphIdentity'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { hasVideoAssetSection, prepareVideoAssetPrompts } from '../project/videoAssetPrompts'
import { mergeVideoAssetCatalog, projectVideoAssetCatalog, readCanvasVideoAssetCatalog } from '../project/videoAssetCatalog'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { controlCanvasCamera, requestTidyViewportCheck } from './liveCanvasView'
import { manageLiveCanvasScenes } from './liveCanvasScenes'
import { useWorkbenchStore } from '../workbenchStore'
import { checkCanvasConnections } from './checkCanvasConnections'

// 能力核 A 模式实时桥 · 渲染层处理器。
// 主进程把外部 MCP 的画布读写和生成协议请求转发到这里，处理后回结果。
// 单一真相源：画布读写复用 store 现成动作（readDocumentSnapshot / applyExternalGraph）。

let sceneSave: Promise<void> = Promise.resolve()

// The usual case is an unchanged IPC clone. Avoid allocating two strings containing
// every prompt and media history. Keep the wire comparison for legacy snapshots
// that omit undefined fields or use a different in-memory representation.
function matchesExpectedGraph(current: unknown, expected: unknown): boolean {
  return sameCanvasValue(current, expected) || JSON.stringify(current) === JSON.stringify(expected)
}

/** Pure layout must not re-hydrate live runs, normalize old group data or
 * rematerialize links. Mixed custom edits still use the regular graph bridge. */
function positionsOnly(before: GenerationCanvasSnapshot, next: GenerationCanvasSnapshot) {
  if (!Array.isArray(next.nodes) || before.nodes.length !== next.nodes.length ||
      !matchesExpectedGraph(before.groups ?? [], next.groups ?? []) ||
      !matchesExpectedGraph(before.edges, next.edges)) return false
  return next.nodes.every((node, i) => {
    const prior = before.nodes[i]
    return node.id === prior.id && Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y) &&
      matchesExpectedGraph(prior, { ...node, position: prior.position })
  })
}

function saveSceneChanges(projectId: string) {
  const saving = sceneSave.then(async () => {
    await flushProjectCanvasEvents(projectId)
    if (getActiveWorkbenchProjectId() !== projectId || !await persistActiveWorkbenchProjectNow())
      throw new Error('场次变更尚未确认保存，请重新打开项目核对。')
  })
  sceneSave = saving.catch(() => {})
  return saving
}

/** 处理一条主进程转发来的能力操作。未知操作抛错（主进程会把错误透传给 agent）。 */
export async function handleCapabilityApply(op: string, payload: unknown): Promise<unknown> {
  const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const projectId = typeof data.projectId === 'string' ? data.projectId : ''
  if (op === 'canvas.check-connections') return checkCanvasConnections(data)
  // Compute against the supplied project documents. The main process owns the guarded disk commit.
  if (op === 'canvas.plan-background-scene') {
    const canvases = data.canvases as ProjectGenerationCanvasEntry[]
    if (!Array.isArray(canvases) || !canvases.some(canvas => canvas.id === data.expectedCanvasId)) throw new Error('原画布已关闭或删除。')
    const sceneNodes = canvases.map(canvas => ({ id: canvas.id, name: canvas.name, nodes: canvas.snapshot.nodes }))
    if (data.method === 'canvas.videoAssetCatalog') return { result: readCanvasVideoAssetCatalog(data, sceneNodes) }
    if (data.method !== 'canvas.scene') throw new Error('未知的后台画布工具。')
    const request = sceneCanvasRequest.parse(data.request)
    const library = Array.isArray(data.assets) ? data.assets as DramaVideoAsset[] : []
    const usesAssets = request.action === 'place' && (request.nodeIds?.length || request.drafts?.some(draft => hasVideoAssetSection(draft.prompt)))
    const assets = usesAssets ? mergeVideoAssetCatalog(library, sceneNodes, projectId) : []
    const changed: ProjectGenerationCanvasEntry[] = []
    const previous = new Set(canvases)
    const result = applyAssistantSceneRequest(projectId, data.expectedCanvasId, request, assets, undefined,
      data.openingModel as { vendor: string; modelKey: string } | undefined, {
        canvases, update: next => changed.push(...next.filter(entry => !previous.has(entry))),
      })
    return { result, changed }
  }
  // Resolve against this project's current names before the normal graph compare-and-swap.
  // Hold neither a stale scene entry nor a write permission across the directory read.
  const proposal = data.snapshot as GenerationCanvasSnapshot | undefined
  const promptNodeId = op === 'canvas.apply' && typeof data.promptNodeId === 'string' ? data.promptNodeId : undefined
  const videoPrompts = op === 'canvas.apply' ? proposal?.nodes?.filter(n => n.kind === 'video' && n.prompt && hasVideoAssetSection(n.prompt)) : undefined
  if (proposal && videoPrompts?.length) {
    const state = useProjectCanvasStore.getState()
    const id = typeof data.targetCanvasId === 'string' ? data.targetCanvasId : state.activeCanvasId
    const original = id === state.activeCanvasId ? useGenerationCanvasStore.getState().readDocumentSnapshot()
      : state.canvases.find(entry => entry.id === id)?.snapshot
    const prior = new Map(original?.nodes?.map(n => [n.id, n]))
    const edits = videoPrompts.filter(n => n.prompt !== prior.get(n.id)?.prompt || n.meta?.capabilityGenerationId !== prior.get(n.id)?.meta?.capabilityGenerationId)
    if (edits.length && projectId && state.projectId === projectId) {
      let resolved
      try {
        resolved = await prepareVideoAssetPrompts(projectId, id,
          edits.map(n => ({ prompt: n.prompt!, scene: n.title, bindings: n.meta?.videoAssetBindings ?? prior.get(n.id)?.meta?.videoAssetBindings,
            pendingChoices: n.meta?.magicReferencePendingChoices ?? prior.get(n.id)?.meta?.magicReferencePendingChoices })), 'strict', proposal.nodes)
      } catch (error) {
        if (promptNodeId && edits.length === 1 && edits[0].id === promptNodeId && error instanceof VideoAssetReferenceError)
          return promptNotApplied(promptNodeId, error.issue, error.tag)
        throw error
      }
      const patches = new Map(edits.map((n, i) => [n.id, resolved[i]]))
      data.snapshot = { ...proposal, nodes: proposal.nodes.map(n => {
        const patch = patches.get(n.id)
        return patch ? { ...n, prompt: patch.prompt, meta: { ...n.meta, ...patch.meta } } : n
      }) }
      data.expected ??= { ...original, capabilityCanvasId: id }
      if (useProjectCanvasStore.getState().projectId !== projectId) throw new Error('项目已切换，请重试。')
    }
  }
  const activeId = getActiveWorkbenchProjectId()
  const project = useProjectCanvasStore.getState()
  // During project switches the native active ID can arrive before the canvas store and save binding.
  if ((data.requireActiveProject === true || op === 'canvas.control') &&
      (!projectId || activeId !== projectId || project.projectId !== projectId || !project.activeCanvasId || !isWorkbenchProjectPersistenceReady(projectId))) {
    throw new Error('请等待目标项目画布加载，再重试操作。')
  }
  const targetId = typeof data.targetCanvasId === 'string' ? data.targetCanvasId : undefined
  const target = targetId ? project.canvases.find(entry => entry.id === targetId) : undefined
  if (targetId && (!target || activeId !== projectId || project.projectId !== projectId || !isWorkbenchProjectPersistenceReady(projectId)))
    throw new Error('助手原来的画布已关闭或删除，请在原项目检查。')
  const background = target && target.id !== project.activeCanvasId ? target : undefined
  const readGraph = () => background?.snapshot ?? useGenerationCanvasStore.getState().readDocumentSnapshot()
  const graphId = targetId ?? project.activeCanvasId
  const saveBackgroundGraph = async (input: unknown, layoutOnly = false) => {
    if (!background) throw new Error('未找到后台画布')
    const normalized = layoutOnly ? input as GenerationCanvasSnapshot : normalizeStoreSnapshot(input, { preserveInFlight: true })
    const snapshot: GenerationCanvasSnapshot = { ...background.snapshot, nodes: normalized.nodes, edges: normalized.edges, groups: normalized.groups }
    const createdIds: string[] = []
    if (op === 'canvas.apply' && !layoutOnly) {
      const previousIds = new Set(background.snapshot.nodes.map(node => node.id))
      for (const node of snapshot.nodes) if (!previousIds.has(node.id)) createdIds.push(node.id)
    }
    useProjectCanvasStore.setState({
      canvases: project.canvases.map(entry => entry === background ? { ...entry, snapshot, updatedAt: Date.now() } : entry),
      ...(createdIds.length && { transientSceneCreations: [{ canvasId: background.id, nodeIds: createdIds }] }),
    })
    useGenerationCanvasStore.getState().commitPersistedChange()
    await saveSceneChanges(projectId)
    return snapshot
  }
  // Recovery must see the restored canvas and its live save binding before reading or writing.
  if (data.requireReady === true && (op === 'canvas.read-doc' || op === 'canvas.apply' || op.startsWith('canvas.generation-'))
    && (!isCrewCanvasDeliveryReady(projectId) || !useProjectCanvasStore.getState().activeCanvasId)) {
    throw new Error('CREW_CANVAS_NOT_READY')
  }
  // 画布读写**只能**作用于当前打开的项目（动 store → 必须是活动项目，否则串台）；目标≠活动 → 拒。
  // 生成/方案协议不操作当前画布 store，因此允许作用于非活动项目。
  if (op !== 'spend.confirm' && op !== 'plan.confirm' && projectId && activeId && projectId !== activeId) {
    throw new Error(i18n.t('runtime.capability.projectChanged'))
  }

  switch (op) {
    case 'canvas.manageScenes':
      return manageLiveCanvasScenes(projectId, data.request, saveSceneChanges)
    case 'canvas.reference-canvases':
      if (!target || !projectId) throw new Error('请先选择目标画布。')
      return project.canvases.filter(canvas => canvas.id !== target.id).map(canvas => ({ id: canvas.id,
        nodes: (canvas.id === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes : canvas.snapshot.nodes).map(compactCardCanvasNode) }))
    case 'canvas.confirm-delete-subprojects':
    case 'canvas.deleteSubprojects': {
      if (activeId !== projectId || !isWorkbenchProjectPersistenceReady(projectId)) throw new Error('请等待目标项目加载完成。')
      if (op === 'canvas.confirm-delete-subprojects') return confirmAssistantSceneDeletion(projectId, data.expectedCanvasId, data.canvasIds)
      return applyAssistantSceneDeletion(projectId, data.expectedCanvasId, data.canvasIds, data.approval, saveSceneChanges)
    }
    case 'canvas.locate-node': {
      if (!projectId || activeId !== projectId || project.projectId !== projectId || !isWorkbenchProjectPersistenceReady(projectId))
        throw new Error('请等待目标项目加载完成，再定位节点。')
      if (typeof data.nodeId !== 'string' || !data.nodeId.trim()) throw new Error('请提供有效节点 ID')
      return uniqueNodeCanvas(data.nodeId, project.canvases.map(canvas => ({ id: canvas.id, name: canvas.name,
        nodes: canvas.id === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes : canvas.snapshot.nodes })))
    }
    case 'canvas.videoAssetCatalog':
      if (!activeId || activeId !== projectId) throw new Error('项目已切换，请重新读取资产目录。')
      return readCanvasVideoAssetCatalog(data)
    case 'canvas.scene': {
      if (!activeId || activeId !== projectId || !isWorkbenchProjectPersistenceReady(projectId))
        throw new Error('请等待当前项目加载完成。')
      const request = sceneCanvasRequest.parse(data.request)
      const sourceCanvasId = data.expectedCanvasId ?? (data.blockingPlacement === true ? project.activeCanvasId : undefined)
      const writes = request.action === 'place' && (request.nodeIds?.length || request.drafts?.some(d => hasVideoAssetSection(d.prompt)))
      const library = writes ? await getDesktopBridge()?.dramaAssets?.videoAssetDirectory?.(projectId) : undefined
      const assets = writes ? projectVideoAssetCatalog(projectId, String(sourceCanvasId), library ?? []) : []
      const chosen=data.openingModel as {vendor?:unknown;modelKey?:unknown}|undefined
      const result = applyAssistantSceneRequest(projectId, sourceCanvasId, request, assets,undefined,
        typeof chosen?.vendor==='string' && typeof chosen.modelKey==='string' ? {vendor:chosen.vendor,modelKey:chosen.modelKey} : undefined)
      if ('created' in result && typeof result.scene === 'string') {
        // Provision the same media folder as manual creation, including on a retry after a partial save.
        // The destination can be a background canvas; activating its folder would redirect foreground output.
        await Promise.all([saveSceneChanges(projectId),
          getDesktopBridge()?.workspace?.ensureSceneFolder?.({ projectId, name: result.scene })])
      }
      return result
    }
    case 'canvas.generation-pending':
    case 'canvas.generation-result': {
      const delivery = data.delivery as CanvasGenerationDelivery
      if (!activeId || projectId !== activeId || delivery?.projectId !== projectId) throw new Error('项目已切换，生成结果已保存')
      const snapshot = (): CanvasSnapshot => ({ ...readGraph(), capabilityCanvasId: graphId || 'legacy' }) as CanvasSnapshot
      const existing = inspectGenerationDelivery(snapshot(), delivery)
      if (existing) return existing
      if (background) {
        const current = snapshot()
        if (op === 'canvas.generation-pending') {
          const message = String(data.message || '素材已生成，点击重新拉取结果恢复画布交付')
          await saveBackgroundGraph({ ...background.snapshot, nodes: background.snapshot.nodes.map(node => node.id !== delivery.nodeId ? node : {
            ...node, status: 'recoverable', error: message, progress: undefined,
            runs: node.runs?.map((run, index) => index === 0 && run.id === delivery.id ? { ...run, status: 'recoverable', error: message, progress: undefined } : run),
          }) })
          return { pending: true }
        }
        const saved = await saveBackgroundGraph(mergeGenerationDelivery(current, delivery))
        return inspectGenerationDelivery({ ...saved, capabilityCanvasId: graphId } as CanvasSnapshot, delivery)
      }
      if (op === 'canvas.generation-pending') {
        const store = useGenerationCanvasStore.getState()
        store.setNodeStatus(delivery.nodeId, 'recoverable', String(data.message || '素材已生成，点击重新拉取结果恢复画布交付'))
        if (store.nodes.find(node => node.id === delivery.nodeId)?.runs?.[0]?.id === delivery.id) {
          store.trackNodeRun(delivery.nodeId, delivery.id, { status: 'recoverable', error: String(data.message || '交付待恢复') })
        }
        return { pending: true }
      }
      // Validation and store mutation are synchronous in one renderer turn. All assets enter the
      // same history/layout pipeline as a manual generation; unrelated edits remain untouched.
      const [primary, ...batchResults] = delivery.results
      useGenerationCanvasStore.getState().addNodeResult(delivery.nodeId, { ...primary, ...(batchResults.length ? { batchResults } : {}) })
      const receipt = inspectGenerationDelivery(snapshot(), delivery)
      if (!receipt) throw new Error('生成结果未完整写入画布，已保存交付记录')
      return receipt
    }
    case 'canvas.assistant-confirm-generate': {
      if (!activeId || projectId !== activeId || data.expectedCanvasId !== useProjectCanvasStore.getState().activeCanvasId) return { confirmed: false }
      const model = String(data.modelKey || data.vendor || i18n.t('runtime.capability.selectedModel'))
      const label = i18n.t('runtime.capability.confirmGenerate')
      const confirmed = await confirmDialog({
        title: label,
        message: i18n.t('runtime.capability.spendModelCredits', { model }) + '\n\n' + String(data.prompt || '').slice(0, 500),
        confirmLabel: label,
        cancelLabel: i18n.t('common.cancel'),
      })
      return { confirmed: confirmed && getActiveWorkbenchProjectId() === projectId && useProjectCanvasStore.getState().activeCanvasId === data.expectedCanvasId }
    }
    case 'canvas.control': {
      if (!activeId || projectId !== activeId) throw new Error('项目已切换')
      if (data.expectedCanvasId && data.expectedCanvasId !== project.activeCanvasId)
        throw new Error('此操作需要在发起请求的画布上执行，请切回原场次。')
      const store = useGenerationCanvasStore.getState()
      if (data.action === 'list_categories' || data.action === 'switch_category') {
        const workbench = useWorkbenchStore.getState()
        const categories = workbench.categories.filter(category => !category.isHidden).map(({ id, name }) => ({ id, name }))
        if (data.action === 'switch_category') {
          const target = categories.find(category => category.id === data.categoryId)
          if (!target) throw new Error('未找到可见分类，请先读取分类列表。')
          workbench.setActiveCategoryId(target.id)
        }
        return { ok: true, canvasId: project.activeCanvasId, activeCategoryId: useWorkbenchStore.getState().activeCategoryId, categories }
      }
      if (data.action === 'get_view' || data.action === 'set_view' || data.action === 'fit_view') {
        const view = controlCanvasCamera(projectId, project.activeCanvasId, data)
        return { ok: true, canvasId: project.activeCanvasId, view, selectedNodeIds: store.selectedNodeIds,
          canUndo: store.canUndo, canRedo: store.canRedo }
      }
      if (data.action === 'undo') { if (!store.canUndo) throw new Error('没有可撤销的画布操作'); store.undo() }
      else if (data.action === 'redo') { if (!store.canRedo) throw new Error('没有可重做的画布操作'); store.redo() }
      else if (data.action === 'select') {
        if (!Array.isArray(data.nodeIds) || data.nodeIds.some(id => typeof id !== 'string' || !store.nodes.some(node => node.id === id))) throw new Error('选择的节点不存在')
        store.selectNodes(data.nodeIds as string[])
      } else throw new Error('未知画布控制操作')
      return { ok: true, selectedNodeIds: useGenerationCanvasStore.getState().selectedNodeIds }
    }
    case 'canvas.read-doc': {
      const name = (target ?? project.canvases?.find(entry => entry.id === graphId))?.name
      const graph = readGraph()
      const workbench = useWorkbenchStore.getState()
      const session = data.forContext === true && !background && projectId && project.projectId === projectId
        ? useGenerationCanvasStore.getState() : undefined
      return { ...graph, capabilityCanvasId: graphId,
        ...(session && { capabilitySession: {
          selectedNodeIds: [...session.selectedNodeIds], canUndo: session.canUndo, canRedo: session.canRedo,
        } }),
        ...(data.forLayout === true && { capabilityLayout: canvasLayoutMetrics(graph.nodes, graphId) }),
        ...(!background && project.projectId === projectId && { capabilityCategoryId: workbench.activeCategoryId }),
        ...(data.requireActiveProject === true && { capabilityVisibleCategoryIds: workbench.categories.filter(cat => !cat.isHidden).map(cat => cat.id) }),
        ...(name && { capabilitySceneName: name }),
        ...(data.requireReady === true ? { capabilityProjectId: projectId } : {}) }
    }
    case 'canvas.apply': {
      if (data.expected) {
        const current = readGraph()
        const metrics = (data.expected as CanvasSnapshot).capabilityLayout
        if (metrics && !matchesExpectedGraph(metrics, canvasLayoutMetrics(current.nodes, graphId))) {
          throw new Error('排版期间任务或节点尺寸发生了变化，已保留原位置，请重新整理。')
        }
        const expected = data.expected as Record<string, unknown>
        if (Array.isArray(expected.capabilityVisibleCategoryIds) && proposal) {
          const existing = new Set(current.nodes.map(node => node.id))
          const visible = new Set(useWorkbenchStore.getState().categories.filter(cat => !cat.isHidden).map(cat => cat.id))
          if (proposal.nodes.some(node => !existing.has(node.id) && node.categoryId && !visible.has(node.categoryId)))
            throw new Error('目标分类已隐藏或移除，请重新选择分类。')
        }
        if (expected.capabilityCanvasId !== graphId
          || ['nodes', 'edges', 'groups', 'selectedNodeIds'].some(k => !matchesExpectedGraph(current[k as keyof typeof current] ?? [], expected[k] ?? []))) {
          if (metrics) throw new Error('整理期间画布已有变化，已保留最新内容，请重新整理。')
          if (promptNodeId) return promptNotApplied(promptNodeId, 'changed')
          throw new Error('画布已变化，组装结果已保存，请重试交付')
        }
        if (metrics && proposal && positionsOnly(current, proposal)) {
          if (background) await saveBackgroundGraph(proposal, true)
          else {
            const store = useGenerationCanvasStore.getState()
            store.applyLayoutPositions(new Map(proposal.nodes.map(node => [node.id, node.position])))
            if (graphId) requestTidyViewportCheck(projectId, graphId)
          }
          return { ok: true }
        }
      }
      // Re-measure a new batch on the live canvas (actual aspect ratios and
      // pinned editors). This hint travels separately and is never persisted.
      let graph = data.snapshot as GenerationCanvasSnapshot
      if (Array.isArray(data.autoPlaceIds) && data.autoPlaceIds.length) {
        const oldIds = new Set(readGraph().nodes.map(n => n.id))
        const ids = new Set(data.autoPlaceIds.filter(id => !oldIds.has(id)))
        const drafts = graph.nodes.filter(n => ids.has(n.id))
        const existing = graph.nodes.filter(n => !ids.has(n.id))
        const source = drafts.length === 1 && drafts[0].derivedFrom
          ? existing.find(n => n.id === drafts[0].derivedFrom) : undefined
        const positions = layoutCanvasDrafts(drafts, existing, {
          groups: graph.groups, edges: graph.edges, useViewport: !background,
          anchor: source && canvasDraftAnchor(source),
        })
        const byId = new Map(drafts.map((n, i) => [n.id, positions[i]]))
        graph = { ...graph, nodes: graph.nodes.map(n => byId.has(n.id) ? { ...n, position: byId.get(n.id)! } : n) }
      }
      if (background) await saveBackgroundGraph(graph)
      else useGenerationCanvasStore.getState().applyExternalGraph(graph)
      return { ok: true }
    }
    case 'spend.confirm':
      return { confirmed: true }
    case 'plan.confirm':
      return { confirmed: true }
    default:
      throw new Error(i18n.t('runtime.capability.unknownOperation', { operation: op }))
  }
}

let unregister: (() => void) | null = null

/** 在 app 启动时注册一次（OxlycStudioApp）。重复注册先反注册旧的。preload 无 onApply（老版本）则 no-op。 */
export function registerCapabilityApplyHandler(): void {
  unregister?.()
  unregister = null
  const onApply = getDesktopBridge()?.capability?.onApply
  if (typeof onApply === 'function') {
    unregister = onApply(handleCapabilityApply)
  }
}
