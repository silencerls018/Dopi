// 画布快照归一化 + 种子节点。从 generationCanvasStore.ts 抽出。
// 注意：这是 store 专用的深度归一化（过滤未知 kind、position 兜底、groups 走 zod、edges 校验端点），
// 与 workbenchPersistence.ts 的轻量直通版 normalizeGenerationCanvasSnapshot 行为不同，故改名 normalizeStoreSnapshot。
import { liveNodeRuns } from './liveNodeRuns'
import { doubaoAspectRecovery } from './doubaoAspectRecovery'
import { isDoubaoMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import { doubaoMediaPauseMessages } from '../../../../electron/shared/doubaoMediaPause'
import { isGenerationNodeKind } from '../model/generationNodeKinds'
import { normalizeNodeStickers } from '../stickers/stickerModel'
import { nodeGroupSchema } from '../model/generationCanvasSchema'
import { isCategoryId } from './canvasGuards'
import { createDefaultGenerationCanvasSnapshot } from './generationCanvasDefaults'
import { materializeDirectorReferenceMentions } from '../model/directorReferenceMentions'
import { materializeShotBlockingEdges } from '../../../../electron/shared/shotBlockingAssetEdges'
import { syncShotBlockingMentions } from '../../../../electron/shared/shotBlockingMentions'
import type {
  GenerationCanvasEdge,
  GenerationCanvasNode,
  GenerationCanvasSnapshot,
  GenerationNodeProgress,
  GenerationNodeRunRecord,
  GenerationNodeRunStatus,
  GenerationNodeStatus,
  NodeGroup,
} from '../model/generationCanvasTypes'

/**
 * 重启收敛：磁盘里 status 仍是 running/queued 的节点 = 上次退出时正在生成（没活着的轮询循环了）。
 * 有 taskId（已落盘）→ 收敛成 `recoverable`：上游可能仍在跑/已出片，给「重新拉取结果」入口（重启后也能拉）。
 * 无 taskId（从没真发出去）→ 收敛成 `idle`：清掉幽灵转圈。progress 一律清空（重启不再假装在转）。
 */
function convergeStuckMidFlightNode(
  node: Omit<GenerationCanvasNode, 'categoryId'>,
): Omit<GenerationCanvasNode, 'categoryId'> {
  if (node.status !== 'running' && node.status !== 'queued' && !(node.status === 'error' && doubaoAspectRecovery(node))) return node
  const runs: GenerationNodeRunRecord[] = Array.isArray(node.runs) ? node.runs : []
  if (runs[0] && liveNodeRuns.has(runs[0].id)) return node
  const taskId = (runs[0]?.taskId || (node.progress as GenerationNodeProgress | undefined)?.taskId || '').trim()
  const savedDelivery = !!node.meta?.capabilityGenerationId && runs[0]?.id === node.meta.capabilityGenerationId
  const nextStatus: GenerationNodeStatus = taskId || savedDelivery ? 'recoverable' : 'idle'
  const nextRunStatus: GenerationNodeRunStatus = taskId || savedDelivery ? 'recoverable' : 'cancelled'
  // Older jobs stored only the translated progress line. A generic request to
  // check the chat does not prove confirmation, failure or a charge.
  const progress = node.progress ?? runs[0]?.progress
  const legacyHint = taskId && progress?.taskId === taskId && !node.error &&
    isDoubaoMediaVendor(runs[0]?.query?.vendor ?? progress.query?.vendor ?? node.meta?.modelVendor)
    ? legacyDoubaoPause(progress.message) : undefined
  const nextRuns = runs.length
    ? [{ ...runs[0], status: nextRunStatus, ...(taskId ? { taskId } : {}), progress: undefined }, ...runs.slice(1)]
    : taskId ? [{ id: node.progress?.runId || `recovered-${node.id}-${taskId}`, taskId,
        status: nextRunStatus, query: node.progress?.query, startedAt: node.progress?.updatedAt || 0, updatedAt: node.progress?.updatedAt || 0 }] : []
  return { ...node, status: nextStatus, progress: undefined, runs: nextRuns, ...(legacyHint && { error: legacyHint }) }
}

function legacyDoubaoPause(message?: string) {
  if (message === '请查看豆包回复，画布仍在查询' || message === 'Check the reply in Doubao. Still waiting for the result.')
    return doubaoMediaPauseMessages.attention
  if (message === '请在豆包中确认，画布会继续查询' || message === 'Confirm in Doubao. The canvas will keep checking.')
    return doubaoMediaPauseMessages.confirmation
}

/**
 * 2026-08-29 前的 LibTV 多段 stdout 会把 imageList 的上传地址误记成 video 批结果。
 * 加载旧项目时只清理这个可精确识别的坏形态；真实 MP4、普通历史和原参考图片节点都不动。
 * 清掉后下一次正常项目持久化会缩小 project.json，并让“全部素材”立即不再显示这些幽灵视频。
 */
function removeMisclassifiedLibtvInputs(
  node: Omit<GenerationCanvasNode, 'categoryId'>,
): Omit<GenerationCanvasNode, 'categoryId'> {
  const isBad = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false
    const result = value as { type?: unknown; url?: unknown; providerUrl?: unknown }
    if (result.type !== 'video') return false
    return [result.url, result.providerUrl].some(
      (url) => typeof url === 'string' && /libtv-res\.liblib\.art\/upload-images\/.*\.bin(?:[?#]|$)/i.test(url),
    )
  }
  const history = Array.isArray(node.history) ? node.history.filter((result) => !isBad(result)) : node.history
  if (!isBad(node.result)) {
    const unchanged = !Array.isArray(node.history) || history?.length === node.history.length
    return unchanged ? node : { ...node, history }
  }
  const nextResult = history?.[0]
  return {
    ...node,
    result: nextResult,
    history,
    status: nextResult ? 'success' : 'idle',
    error: undefined,
  }
}

export function normalizeStoreSnapshot(input: unknown, options: { preserveInFlight?: boolean } = {}): GenerationCanvasSnapshot {
  if (!input || typeof input !== 'object') {
    // 默认画布单一真相源：此前这里自持一份不带 categoryId 的 seedNodes 拷贝，
    // 是「新建项目触发 legacy 迁移」的又一入口（审计 A4）。
    return createDefaultGenerationCanvasSnapshot()
  }
  const raw = input as Record<string, unknown>
  const nodes = Array.isArray(raw.nodes)
    ? raw.nodes.flatMap((item): GenerationCanvasNode[] => {
        if (!item || typeof item !== 'object') return []
        const node = item as Record<string, unknown>
        const id = typeof node.id === 'string' ? node.id.trim() : ''
        const kind = isGenerationNodeKind(node.kind) ? node.kind : null
        const positionRaw = node.position && typeof node.position === 'object' ? node.position as Record<string, unknown> : {}
        const x = typeof positionRaw.x === 'number' && Number.isFinite(positionRaw.x) ? positionRaw.x : 0
        const y = typeof positionRaw.y === 'number' && Number.isFinite(positionRaw.y) ? positionRaw.y : 0
        if (!id || !kind) return []
        const rawCategoryId = typeof node.categoryId === 'string' ? node.categoryId.trim() : undefined
        const categoryId = isCategoryId(rawCategoryId) ? rawCategoryId : undefined
        const { categoryId: _discardedCategoryId, ...nodeWithoutCategoryId } = node
        const normalizedNode: Omit<GenerationCanvasNode, 'categoryId'> = {
          ...(nodeWithoutCategoryId as Omit<GenerationCanvasNode, 'categoryId'>),
          id,
          kind,
          title: typeof node.title === 'string' ? node.title : id,
          position: { x, y },
          ...(node.stickers !== undefined ? { stickers: normalizeNodeStickers(node.stickers) } : {}),
        }
        const convergedNode = removeMisclassifiedLibtvInputs(options.preserveInFlight ? normalizedNode : convergeStuckMidFlightNode(normalizedNode))
        return [categoryId ? { ...convergedNode, categoryId } : convergedNode]
      })
    : []
  const nodeIds = new Set(nodes.map((node) => node.id))
  const usedEdgeIds = new Set<string>()
  const edges = Array.isArray(raw.edges)
    ? raw.edges.flatMap((item): GenerationCanvasEdge[] => {
        if (!item || typeof item !== 'object') return []
        const edge = item as Record<string, unknown>
        const id = typeof edge.id === 'string' ? edge.id.trim() : ''
        const source = typeof edge.source === 'string' ? edge.source.trim() : ''
        const target = typeof edge.target === 'string' ? edge.target.trim() : ''
        if (!id || !source || !target || !nodeIds.has(source) || !nodeIds.has(target)) return []
        let uniqueId = id
        // 2026-08-07 之前 createEdgeId 只含 source+target，同两点多标签边会撞 id，
        // React key / 命中 / 改标签 / 断开都变得歧义。恢复时仅修复重复项，首条保持旧 id；
        // suffix 由快照顺序确定，同一快照多次恢复结果一致。
        if (usedEdgeIds.has(uniqueId)) {
          let suffix = typeof edge.order === 'number' && Number.isFinite(edge.order) ? edge.order : usedEdgeIds.size
          uniqueId = `${id}::${suffix}`
          while (usedEdgeIds.has(uniqueId)) {
            suffix += 1
            uniqueId = `${id}::${suffix}`
          }
        }
        usedEdgeIds.add(uniqueId)
        return [{ ...(edge as GenerationCanvasEdge), id: uniqueId, source, target }]
      })
    : []
  const selectedNodeIds = Array.isArray(raw.selectedNodeIds)
    ? raw.selectedNodeIds.filter((id): id is string => typeof id === 'string' && nodeIds.has(id))
    : []
  const parsedGroups = Array.isArray(raw.groups)
    ? raw.groups.flatMap((group): NodeGroup[] => {
        const parsed = nodeGroupSchema.safeParse(group)
        if (!parsed.success) return []
        return [{
          ...parsed.data,
          nodeIds: Array.from(new Set(parsed.data.nodeIds.filter((id) => nodeIds.has(id)))),
        }]
      })
    : []
  const groupById = new Map(parsedGroups.map((group) => [group.id, group]))
  const groups = parsedGroups.map((group) => {
    if (!group.parentGroupId) return group
    const parent = groupById.get(group.parentGroupId)
    if (!parent || parent.id === group.id || parent.categoryId !== group.categoryId) {
      const { parentGroupId: _invalid, ...rest } = group
      return rest as NodeGroup
    }
    const visited = new Set([group.id])
    let cursor: NodeGroup | undefined = parent
    while (cursor) {
      if (visited.has(cursor.id)) {
        const { parentGroupId: _cyclic, ...rest } = group
        return rest as NodeGroup
      }
      visited.add(cursor.id)
      cursor = cursor.parentGroupId ? groupById.get(cursor.parentGroupId) : undefined
    }
    return group
  })
  const materializedNodes = nodes.map((node) => {
    const materialized = materializeDirectorReferenceMentions(node, nodes, edges)
    const bindingsChanged = Array.isArray(node.meta?.directorReferenceTags)
      && JSON.stringify(node.meta?.directorReferenceBindings ?? []) !== JSON.stringify(materialized.bindings)
    if (node.prompt === materialized.prompt && !bindingsChanged) return node
    return {
      ...node,
      prompt: materialized.prompt,
      ...(node.meta?.crewSourcePrompt === node.prompt && node.prompt !== materialized.prompt ? { meta: { ...node.meta, crewSourcePrompt: materialized.prompt } } : {}),
      ...(bindingsChanged ? { meta: { ...(node.meta || {}), directorReferenceBindings: materialized.bindings } } : {}),
    }
  })
  return {
    ...(raw.generationDefaults && typeof raw.generationDefaults === 'object' ? { generationDefaults: raw.generationDefaults as GenerationCanvasSnapshot['generationDefaults'] } : {}),
    ...materializeShotBlockingEdges(syncShotBlockingMentions(materializedNodes,{upgradeExistingOnly:true}),edges),
    groups,
    selectedNodeIds,
  }
}
