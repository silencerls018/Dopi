import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { getActiveWorkbenchProjectId, isWorkbenchProjectPersistenceReady, persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { sceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { applyAssistantSceneRequest } from '../project/assistantSceneCanvas'
import { flushProjectCanvasEvents } from '../generationCanvas/events/canvasEventEmitter'
import { getDesktopBridge } from '../../desktop/bridge'
import i18n from '../../i18n'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { isCrewCanvasDeliveryReady } from '../creation/crewCanvasDeliveryReady'
import { confirmDialog } from '../../design/confirmDialogStore'
import { inspectGenerationDelivery, mergeGenerationDelivery, type CanvasGenerationDelivery } from '../../../electron/shared/canvasGenerationDelivery'
import type { CanvasSnapshot } from '../../../electron/capabilityCore/canvasGraph'
import { normalizeStoreSnapshot } from '../generationCanvas/store/canvasSnapshotNormalizer'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { hasVideoAssetSection, prepareVideoAssetPrompts } from '../project/videoAssetPrompts'
import { projectVideoAssetCatalog, readCanvasVideoAssetCatalog } from '../project/videoAssetCatalog'

// 能力核 A 模式实时桥 · 渲染层处理器。
// 主进程把外部 MCP 的画布读写和生成协议请求转发到这里，处理后回结果。
// 单一真相源：画布读写复用 store 现成动作（readDocumentSnapshot / applyExternalGraph）。

let sceneSave: Promise<void> = Promise.resolve()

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
  // Resolve against this project's current names before the normal graph compare-and-swap.
  // Hold neither a stale scene entry nor a write permission across the directory read.
  const proposal = data.snapshot as GenerationCanvasSnapshot | undefined
  const videoPrompts = op === 'canvas.apply' ? proposal?.nodes?.filter(n => n.kind === 'video' && n.prompt && hasVideoAssetSection(n.prompt)) : undefined
  if (proposal && videoPrompts?.length) {
    const state = useProjectCanvasStore.getState()
    const id = typeof data.targetCanvasId === 'string' ? data.targetCanvasId : state.activeCanvasId
    const original = id === state.activeCanvasId ? useGenerationCanvasStore.getState().readDocumentSnapshot()
      : state.canvases.find(entry => entry.id === id)?.snapshot
    const prior = new Map(original?.nodes?.map(n => [n.id, n]))
    const edits = videoPrompts.filter(n => n.prompt !== prior.get(n.id)?.prompt || n.meta?.capabilityGenerationId !== prior.get(n.id)?.meta?.capabilityGenerationId)
    if (edits.length && projectId && state.projectId === projectId) {
      const resolved = await prepareVideoAssetPrompts(projectId, id, edits.map(n => ({ prompt: n.prompt!, scene: n.title, bindings: prior.get(n.id)?.meta?.videoAssetBindings })))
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
  const targetId = typeof data.targetCanvasId === 'string' ? data.targetCanvasId : undefined
  const target = targetId ? project.canvases.find(entry => entry.id === targetId) : undefined
  if (targetId && (!target || activeId !== projectId || project.projectId !== projectId || !isWorkbenchProjectPersistenceReady(projectId)))
    throw new Error('助手原来的画布已关闭或删除，请在原项目检查。')
  const background = target && target.id !== project.activeCanvasId ? target : undefined
  const readGraph = () => background?.snapshot ?? useGenerationCanvasStore.getState().readDocumentSnapshot()
  const graphId = targetId ?? project.activeCanvasId
  const saveBackgroundGraph = async (input: unknown) => {
    if (!background) throw new Error('未找到后台画布')
    const normalized = normalizeStoreSnapshot(input, { preserveInFlight: true })
    const snapshot: GenerationCanvasSnapshot = { ...background.snapshot, nodes: normalized.nodes, edges: normalized.edges, groups: normalized.groups }
    useProjectCanvasStore.setState({ canvases: project.canvases.map(entry => entry === background ? { ...entry, snapshot, updatedAt: Date.now() } : entry) })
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
    case 'canvas.videoAssetCatalog':
      if (!activeId || activeId !== projectId) throw new Error('项目已切换，请重新读取资产目录。')
      return readCanvasVideoAssetCatalog(data)
    case 'canvas.scene': {
      if (!activeId || activeId !== projectId || !isWorkbenchProjectPersistenceReady(projectId))
        throw new Error('请等待当前项目加载完成。')
      const request = sceneCanvasRequest.parse(data.request)
      const writes = request.action === 'place' && (request.nodeIds?.length || request.drafts?.some(d => hasVideoAssetSection(d.prompt)))
      const library = writes ? await getDesktopBridge()?.dramaAssets?.videoAssetDirectory?.(projectId) : undefined
      const assets = writes ? projectVideoAssetCatalog(projectId, String(data.expectedCanvasId), library ?? []) : []
      const result = applyAssistantSceneRequest(projectId, data.expectedCanvasId, request, assets)
      if (request.action === 'place') await saveSceneChanges(projectId)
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
      const confirmed = await confirmDialog({ title: '确认生成', message: `画布助手将使用 ${String(data.modelKey || data.vendor || '所选模型')} 生成内容，会消耗模型额度。\n\n${String(data.prompt || '').slice(0, 500)}`, confirmLabel: '确认生成', cancelLabel: '取消' })
      return { confirmed: confirmed && getActiveWorkbenchProjectId() === projectId && useProjectCanvasStore.getState().activeCanvasId === data.expectedCanvasId }
    }
    case 'canvas.control': {
      if (!activeId || projectId !== activeId) throw new Error('项目已切换')
      if (data.expectedCanvasId && data.expectedCanvasId !== project.activeCanvasId)
        throw new Error('选择、撤销和重做需要在发起请求的画布上操作，请切回原场次。')
      const store = useGenerationCanvasStore.getState()
      if (data.action === 'undo') { if (!store.canUndo) throw new Error('没有可撤销的画布操作'); store.undo() }
      else if (data.action === 'redo') { if (!store.canRedo) throw new Error('没有可重做的画布操作'); store.redo() }
      else if (data.action === 'select') {
        if (!Array.isArray(data.nodeIds) || data.nodeIds.some(id => typeof id !== 'string' || !store.nodes.some(node => node.id === id))) throw new Error('选择的节点不存在')
        store.selectNodes(data.nodeIds as string[])
      } else throw new Error('未知画布控制操作')
      return { ok: true, selectedNodeIds: useGenerationCanvasStore.getState().selectedNodeIds }
    }
    case 'canvas.read-doc':
      return { ...readGraph(), capabilityCanvasId: graphId,
        ...(target ? { capabilitySceneName: target.name } : {}),
        ...(data.requireReady === true ? { capabilityProjectId: projectId } : {}) }
    case 'canvas.apply':
      if (data.expected) {
        const current = readGraph()
        const expected = data.expected as Record<string, unknown>
        if (expected.capabilityCanvasId !== graphId
          || ['nodes', 'edges', 'groups', 'selectedNodeIds'].some(k => JSON.stringify(current[k as keyof typeof current] ?? []) !== JSON.stringify(expected[k] ?? []))) {
          throw new Error('画布已变化，组装结果已保存，请重试交付')
        }
      }
      if (background) await saveBackgroundGraph(data.snapshot)
      else useGenerationCanvasStore.getState().applyExternalGraph(data.snapshot)
      return { ok: true }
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
