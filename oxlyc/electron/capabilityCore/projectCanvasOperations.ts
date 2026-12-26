import { listProjectsForTools, createProject } from '../projects/repository'
import { applyBlockingReference } from '../shared/blockingShot'
import { projectShotCue } from './canvasBlocking'
import {
  addAssetGroups,
  addNodes,
  connectNodes,
  deleteNodes,
  readCanvas,
  setNodePrompt,
  type ConnectionSpec,
  type AssetGroupSpec,
  type NodeSpec,
  type CanvasSnapshot,
} from './canvasGraph'
import { canvasNodeText } from './canvasNodeText'
import { canvasPromptVersion } from './canvasReadView'
import type { ProjectGateway } from './gateway'
import { planCanvasMutation, type CanvasMutationOptions } from './canvasMutation'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'

// ── 工程级 ─────────────────────────────────────────────────────────────

export function listAllProjects(): Array<{ id: string; name: string; updatedAt: number }> {
  return listProjectsForTools().map((project) => ({ id: project.id, name: project.name, updatedAt: project.updatedAt,
    ...(project.missing && { unavailable: true }) }))
}

export function createNamedProject(name?: string): { id: string; name: string } {
  const record = createProject(name ? { name } : {})
  return { id: record.id, name: record.name }
}

// ── 画布级（经 ProjectGateway：A 模式转发渲染层 / B 模式直写盘，统一逻辑）──────

export async function readProjectCanvas(gateway: ProjectGateway, inspectNodeId?: string, linkOffset = 0) {
  const doc = await gateway.readDoc()
  return { ...readCanvas(doc,inspectNodeId,linkOffset), ...(doc.capabilityCanvasId && { targetCanvasId: doc.capabilityCanvasId }),
    ...(doc.capabilitySceneName && { canvasName: doc.capabilitySceneName }) }
}

export async function addProjectNodes(gateway: ProjectGateway, specs: NodeSpec[], projectId = ''): Promise<{ ids: string[]; cancelled?: boolean }> {
  // 方案门（Phase B）：≥2 节点 = 一套「方案」→ 落画布前弹应用内确认卡（app 开着时；headless 直放行）。
  // 让用户看到外部 agent 要在自己画布上建什么、可否决。单节点不弹（免费可撤、不加摩擦）。拒绝→不落、回 cancelled。
  if (specs.length >= 2) {
    const approved = await gateway.confirmPlan({
      projectId,
      nodeCount: specs.length,
      titles: specs.map((spec) => (typeof spec.title === 'string' ? spec.title.trim() : '')).filter(Boolean).slice(0, 8),
    })
    if (!approved) return { ids: [], cancelled: true }
  }
  const doc = await gateway.readDoc()
  const { snapshot, ids, autoIds } = addNodes(doc, specs)
  const created = new Set(ids)
  for (const node of snapshot.nodes) {
    if (!created.has(node.id)) continue
    if (node.kind === 'video' && node.prompt?.trim()) {
      node.prompt = applyBlockingReference(node.prompt, projectShotCue(projectId, snapshot.capabilityCanvasId, node, snapshot.nodes, snapshot.edges))
    }
  }
  await gateway.apply(snapshot, doc, undefined, autoIds)
  return { ids }
}

/** 美术资产专用：一次性把命名组和图片提示词草稿铺入无限画布，不触发生成。 */
export async function addProjectAssetGroups(
  gateway: ProjectGateway,
  specs: AssetGroupSpec[],
): Promise<{ groups: Array<{ groupId: string; name: string; nodeIds: string[]; parentGroupId?: string }> }> {
  if (!specs.length || specs.length > 24) throw new Error('资产组数量必须为 1–24')
  for (const group of specs) {
    if (!group.name?.trim() || !group.groupKey?.trim() || !group.assetType) throw new Error('资产组缺少 name、groupKey 或 assetType')
    if (!['character', 'scene', 'prop'].includes(group.assetType)) throw new Error(`不支持的资产类型: ${group.assetType}`)
    if (group.parentGroup && (!group.parentGroup.key?.trim() || !group.parentGroup.name?.trim())) throw new Error(`资产组“${group.name}”的 parentGroup 缺少 key 或 name`)
    if (!Array.isArray(group.nodes) || !group.nodes.length || group.nodes.length > 12) throw new Error(`资产组“${group.name}”的节点数量必须为 1–12`)
    for (const node of group.nodes) {
      if (!node.assetId?.trim() || !node.title?.trim() || !node.prompt?.trim()) throw new Error(`资产组“${group.name}”存在缺少 assetId、title 或 prompt 的节点`)
      if (node.prompt.length > 20_000) throw new Error(`资产节点“${node.title}”的 prompt 超过 20000 字符`)
    }
  }
  const before = await gateway.readDoc()
  const result = addAssetGroups(before, specs)
  if (result.groups.length) await gateway.apply(result.snapshot, before, undefined,
    result.snapshot.nodes.slice(before.nodes.length).map(n => n.id))
  return { groups: result.groups }
}

export async function connectProjectNodes(gateway: ProjectGateway, connections: ConnectionSpec[],
  check?: (snapshot: CanvasSnapshot, connections: ConnectionSpec[]) => Promise<(string | null)[]>): Promise<{
  edgeIds: string[]
  skipped: Array<{ connection: ConnectionSpec; reason: string }>
}> {
  if (!connections.length || connections.some(link => typeof link?.source !== 'string' || !link.source || typeof link?.target !== 'string' || !link.target))
    throw new Error('请为每条连线指定起点节点 source 和终点节点 target。')
  const before = await gateway.readDoc()
  const rejections = await check?.(before, connections)
  const result = connectNodes(before, connections, rejections)
  if (result.edgeIds.length) await gateway.apply(result.snapshot, before)
  return { edgeIds: result.edgeIds, skipped: result.skipped }
}

export async function setProjectNodePrompt(gateway: ProjectGateway, nodeId: string, prompt: string, title?: string, projectId = '', version?: string): Promise<{ changed: boolean }> {
  const doc = await gateway.readDoc()
  const node = doc.nodes.find(item => item.id === nodeId)
  if (!node) throw new CanvasOperationRejected(`画布「${doc.capabilitySceneName || doc.capabilityCanvasId || '当前画布'}」中找不到节点「${nodeId}」，请核对该场次的节点 ID。`, 'not_found')
  if (version !== undefined && canvasPromptVersion(canvasNodeText(node)) !== version) throw new CanvasOperationRejected('提示词版本已变化，请重读完整正文后修改。', 'revision_changed')
  if (node.locked) throw new CanvasOperationRejected(`节点已锁定，请先在画布解锁：${node.title || nodeId}`, 'locked')
  if (node?.kind === 'video' && prompt.trim()) {
    prompt = applyBlockingReference(prompt, projectShotCue(projectId, doc.capabilityCanvasId, { ...node, prompt, title: title ?? node.title }, doc.nodes, doc.edges))
  }
  const { snapshot, changed } = setNodePrompt(doc, nodeId, prompt, title)
  if (changed) await gateway.apply(snapshot, doc, undefined, undefined, nodeId)
  return { changed }
}

export async function deleteProjectNodes(gateway: ProjectGateway, nodeIds: string[], requireAll = false, options?: CanvasMutationOptions) {
  if (!nodeIds.length || nodeIds.some(id => typeof id !== 'string' || !id.trim()))
    throw new CanvasOperationRejected('nodeIds 必须是非空节点 ID 列表。', 'invalid_arguments')
  const doc = await gateway.readDoc(undefined, { forLayout: true })
  const commit = planCanvasMutation(doc, options, 'delete')
  const targets = new Set(nodeIds)
  const { snapshot, deleted } = deleteNodes(doc, nodeIds)
  if (requireAll && (!deleted.length || deleted.length !== targets.size || new Set(deleted).size !== targets.size))
    throw new CanvasOperationRejected('未删除任何节点。请从目标子项目列出真实节点 ID，然后按场次分别传 targetCanvasId 和 nodeIds。删除子项目本身请用 oxlyc_delete_subprojects。', 'not_found')
  return { deleted: options?.dryRun ? [] : deleted, ...await commit(gateway, snapshot) }
}
