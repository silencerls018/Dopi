// 能力核 · 纯图操作领域层（见 docs/archive/plan/2026-06-20-capability-core-headless-exposure.md）。
//
// 这是「外部 agent / CLI / MCP 驱动 oxlyc 画布」的最底层：把对画布工程的语义操作
// （建节点 / 连线 / 改提示词 / 删节点 / 读画布）实现成**纯函数**——输入一份
// GenerationCanvasSnapshot（即 project.json 的 payload.generationCanvas，纯 JSON），
// 输出新的 snapshot + 受影响的 id。零 electron、零 store、零副作用，故可在纯 Node 单测。
//
// 新建节点与前端共用分类和镜号规则，落盘时即具备完整身份。
import { randomUUID } from 'node:crypto'
import { planCanvasInsertion } from '../shared/canvasWorkflowLayout'
import { CANVAS_COLUMN_GAP, NODE_RENDER_SAFETY, storedFootprint } from '../shared/canvasInsertionGeometry'
import { creatableCanvasNodeKinds } from '../shared/canvasControl'
import { isCanvasEdgeMode, nextEdgeOrderForTarget } from '../shared/canvasEdgeOrder'
import { removeCanvasNodes } from '../shared/removeCanvasNodes'
import { releaseDeletedVideoBindings } from '../shared/magicReferenceBindings'
import { getDefaultCategoryForNodeKind, isShotNumberedNode, nextShotIndex } from '../shared/canvasNodeDefaults'
import { upsertPromptAssetReference } from '../shared/assetReferenceName'
import { markdownToTiptapContent } from './markdownToTiptap'
import { canvasNodeText } from './canvasNodeText'
import { canvasFocus, type CanvasFocus } from '../shared/canvasFocus'
import { materializeShotBlockingEdges } from '../shared/shotBlockingAssetEdges'
import { rejectShotOriginParams } from '../shared/shotBlockingOrigin'
import { shotBlockingUsagesForNode, type ShotBlockingUsage } from '../shared/shotBlockingUsages'

/** 画布快照（project.json payload.generationCanvas 的纯 JSON 形状）。 */
export type CanvasSnapshot = {
  /** Live, read-only session state, never part of the document or its revision. */
  capabilitySession?: { selectedNodeIds: string[]; canUndo: boolean; canRedo: boolean }
  /** Transient, only requested for layout. Never part of a saved project. */
  capabilityLayout?: { sizes: Record<string, { width: number; height: number }>; busyNodeIds: string[] }
  capabilityCanvasId?: string
  capabilitySceneName?: string
  capabilityCategoryId?: string
  /** Live category directory for explicit draft placement. Never persisted. */
  capabilityVisibleCategoryIds?: readonly string[]
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  groups?: CanvasGroup[]
  selectedNodeIds?: string[]
}

export type CanvasNode = {
  id: string
  kind: string
  title: string
  position: { x: number; y: number }
  size?: { width: number; height: number }
  prompt?: string
  references?: string[]
  status?: string
  categoryId?: string
  shotIndex?: number
  meta?: Record<string, unknown>
  [key: string]: unknown
}

export type CanvasEdge = {
  id: string
  source: string
  target: string
  mode?: string
  order?: number
  viaPromptReference?: boolean
  viaGroupId?: string
}

export type CanvasGroup = {
  id: string
  name: string
  categoryId: string
  nodeIds: string[]
  inputLinks?: { sourceNodeId: string; mode?: string }[]
  outputLinks?: { targetNodeId: string }[]
  createdAt: number
  updatedAt: number
  [key: string]: unknown
}

/** 建节点入参——只收语义字段，几何缺省由这里补最小值（renderer 会再归一）。 */
export type NodeSpec = {
  categoryId?: string
  kind?: string
  title?: string
  prompt?: string
  x?: number
  y?: number
  references?: string[]
  /** 推荐模型（vendor 侧 modelKey，如 seedance-2）。落进 node.meta.modelKey，renderer 据此预选模型。 */
  modelKey?: string
  /** 生成参数（画面比例 aspect_ratio、分辨率 width/height、seed、duration 等）。落进 node.meta。 */
  params?: Record<string, unknown>
  /** 其余节点级元数据（透传进 node.meta，供 renderer 自铺）。 */
  meta?: Record<string, unknown>
}

export type AssetGroupSpec = {
  name?: string
  groupKey?: string
  assetType?: 'character' | 'scene' | 'prop'
  /** 独立美术场次板：同 key 的资产小组自动收进同一场次大组。 */
  parentGroup?: { key?: string; name?: string }
  nodes?: Array<NodeSpec & { assetId?: string }>
}

export type GeneratedAssetReference = { name: string; description: string; nodeIds: string[] }

export type ConnectionSpec = {
  source: string
  target: string
  mode?: string
}

// 最小默认尺寸：仅供 headless 建节点占位，renderer 的 registry.defaultSize 是权威，
// 节点带 size 时各几何子系统用 node.size（getNodeSize 单一真相源），缺省才回退。
// 这里给一个保守通用值，不按 kind 细分——避免在主进程复制 registry（那才是并行版）。
const DEFAULT_NODE_SIZE = { width: 340, height: 280 }

let idCounter = 0

/**
 * 生成稳定且不撞的 id。不可用 Date.now()/Math.random() 之外的来源——这里用
 * crypto.randomUUID 保证跨进程唯一（撞 id 是「文字 clip 撞 id」那类 P0 的根因，见
 * clip-timeline-walkthrough 记忆），prefix 标明类型便于排错。
 */
function genId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${randomUUID().slice(0, 8)}-${idCounter.toString(36)}`
}

function cloneSnapshot(snapshot: CanvasSnapshot): CanvasSnapshot {
  return {
    ...(snapshot.capabilityCanvasId ? { capabilityCanvasId: snapshot.capabilityCanvasId } : {}),
    nodes: snapshot.nodes.map((node) => ({ ...node })),
    edges: snapshot.edges.map((edge) => ({ ...edge })),
    ...(snapshot.groups
      ? { groups: snapshot.groups.map((group) => ({ ...group, nodeIds: [...group.nodeIds] })) }
      : {}),
    ...(snapshot.selectedNodeIds ? { selectedNodeIds: [...snapshot.selectedNodeIds] } : {}),
  }
}

/** 空快照（新工程 / payload 缺 generationCanvas 时的兜底）。 */
export function emptyCanvasSnapshot(): CanvasSnapshot {
  return { nodes: [], edges: [], groups: [], selectedNodeIds: [] }
}

/** 把任意 unknown（来自 project.json）规整成可操作的 CanvasSnapshot，坏数据降级为空。 */
export function normalizeSnapshot(value: unknown): CanvasSnapshot {
  if (!value || typeof value !== 'object') return emptyCanvasSnapshot()
  const raw = value as Record<string, unknown>
  const nodes = Array.isArray(raw.nodes) ? (raw.nodes as CanvasNode[]) : []
  const edges = Array.isArray(raw.edges) ? (raw.edges as CanvasEdge[]) : []
  return {
    ...(typeof raw.capabilityCanvasId === 'string' ? { capabilityCanvasId: raw.capabilityCanvasId } : {}),
    ...(typeof raw.capabilitySceneName === 'string' && raw.capabilitySceneName.trim() ? { capabilitySceneName: raw.capabilitySceneName.trim() } : {}),
    ...(typeof raw.capabilityCategoryId === 'string' && raw.capabilityCategoryId ? { capabilityCategoryId: raw.capabilityCategoryId } : {}),
    // Reads and layout edits need the same usable coordinates for partially specified nodes.
    nodes: nodes.filter(node => node && typeof node.id === 'string').map(node =>
      Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y) ? node : {
        ...node, position: {
          x: Number.isFinite(node.position?.x) ? node.position.x : 0,
          y: Number.isFinite(node.position?.y) ? node.position.y : 0,
        },
      }),
    edges: edges.filter((edge) => edge && typeof edge.id === 'string' && typeof edge.source === 'string' && typeof edge.target === 'string'),
    groups: Array.isArray(raw.groups)
      ? (raw.groups as CanvasGroup[]).filter(
          (group) => group && typeof group.id === 'string' && Array.isArray(group.nodeIds),
        )
      : [],
    selectedNodeIds: Array.isArray(raw.selectedNodeIds) ? (raw.selectedNodeIds as string[]) : [],
  }
}

// Only return public, editable controls for the one node requested. Node
// metadata can also contain draft text, local paths and private receipts.
function storedGenerationParams(meta: CanvasNode['meta']) {
  if (!meta) return
  const params: Record<string, string | number> = {}
  for (const key of ['aspect_ratio', 'width', 'height', 'resolution', 'duration', 'fps', 'steps', 'cfgScale', 'seed']) {
    const value = meta[key]
    if (typeof value === 'number' && Number.isFinite(value) ||
        typeof value === 'string' && value.length <= 40 && /^[\d.:×xX/ _-]+[pPkK]?$/u.test(value)) params[key] = value
  }
  return Object.keys(params).length ? params : undefined
}

// A video can have more incoming pictures than fit on one detailed link page.
// Include their complete titles in wire order without exposing URLs or implying
// that the order is a title. For a larger set use the paged graph as usual.
function connectedImageTitles(snapshot: CanvasSnapshot, nodeId: string) {
  const byId = new Map(snapshot.nodes.map(node => [node.id, node]))
  if (byId.get(nodeId)?.kind !== 'video') return
  const names: string[] = []
  const inputs = snapshot.edges.filter(edge => edge.target === nodeId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  for (const edge of inputs) {
    const source = byId.get(edge.source)
    const result = source?.result as { type?: string; url?: string } | undefined
    if (result?.type !== 'image' || !result.url) continue
    const title = source?.title?.trim()
    if (!title || title.length > 200 || names.length >= 32) return
    names.push(title)
  }
  if (names.length && JSON.stringify(names).length <= 1000) return names
}

/** 读画布：返回精简到「外部 agent 需要据此决策」的字段，不灌完整 raw（R2 极简）。 */
export function readCanvas(snapshot: CanvasSnapshot, inspectNodeId?: string, linkOffset = 0): {
  focus?: CanvasFocus
  connectedImageTitles?: string[]
  shotBlocking?: {nodeId:string; usages:ShotBlockingUsage[]}
  nodes: Array<{ id: string; kind: string; title: string; prompt: string; status: string; position: { x: number; y: number }; size?: { width: number; height: number }; locked: boolean; references?: string[]; modelKey?: string; params?: Record<string, string | number>; hasResult: boolean; categoryId: string; groupId: string }>
  edges: Array<{ id: string; source: string; target: string; mode: string }>
  groups: Array<{ id: string; name: string; categoryId: string; nodeIds: string[]; groupKey: string }>
} {
  return {
    ...(inspectNodeId && { focus: canvasFocus(snapshot, [inspectNodeId], 'selection', linkOffset),
      connectedImageTitles: connectedImageTitles(snapshot, inspectNodeId), shotBlocking:{nodeId:inspectNodeId,
      usages:shotBlockingUsagesForNode(inspectNodeId,snapshot.nodes,snapshot.edges)} }),
    nodes: snapshot.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      title: node.title || '',
      prompt: canvasNodeText(node),
      status: typeof node.status === 'string' ? node.status : 'idle',
      position: node.position || { x: 0, y: 0 },
      size: node.size,
      locked: Boolean(node.locked),
      references: node.references,
      modelKey: typeof node.meta?.modelKey === 'string' ? node.meta.modelKey : undefined,
      ...(inspectNodeId === node.id && { params: storedGenerationParams(node.meta) }),
      hasResult: Boolean(node.result),
      categoryId: typeof node.categoryId === 'string' ? node.categoryId : 'shots',
      groupId: typeof node.groupId === 'string' ? node.groupId : '',
    })),
    edges: snapshot.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      mode: edge.mode || 'reference',
    })),
    groups: (snapshot.groups || []).map((group) => ({
      id: group.id,
      name: group.name,
      categoryId: group.categoryId,
      nodeIds: [...group.nodeIds],
      groupKey: typeof group.groupKey === 'string' ? group.groupKey : '',
    })),
  }
}

/** Build a draft without deciding its placement until its category, group and links are known. */
export function createCanvasDraft(spec: NodeSpec): CanvasNode {
  rejectShotOriginParams(spec.meta)
  rejectShotOriginParams(spec.params)
  if ([spec.x, spec.y].some(value => value !== undefined && !Number.isFinite(value))) throw new Error('节点坐标必须是有限数字')
  const id = genId('node')
  const kind = (spec.kind && spec.kind.trim()) || 'text'
  if (!creatableCanvasNodeKinds.some(value => value === kind)) throw new Error(`未知画布节点类型：${kind}`)
  // 把「推荐模型 + 生成参数 + 其它元数据」合并进 node.meta（renderer 的 plannedNodeMeta 自铺同源）。
  const meta: Record<string, unknown> = { ...(spec.meta || {}) }
  if (spec.modelKey) meta.modelKey = spec.modelKey
  if (spec.params && typeof spec.params === 'object') {
    for (const [key, value] of Object.entries(spec.params)) {
      if (value !== undefined) meta[key] = value
    }
  }
  return {
    id,
    kind,
    categoryId: getDefaultCategoryForNodeKind(kind),
    title: (spec.title && spec.title.trim()) || '',
    position: {
      x: spec.x ?? 0,
      y: spec.y ?? 0,
    },
    size: { ...DEFAULT_NODE_SIZE },
    ...(spec.prompt ? { prompt: spec.prompt } : {}),
    ...(kind === 'text' && spec.prompt ? { contentJson: { type: 'doc', content: markdownToTiptapContent(spec.prompt) } } : {}),
    ...(spec.references && spec.references.length ? { references: [...spec.references] } : {}),
    ...(Object.keys(meta).length ? { meta } : {}),
    status: 'idle',
  }
}

/** Only mutates the new draft records of an uncommitted snapshot. */
export function arrangeCanvasDrafts(snapshot: CanvasSnapshot, ids: string[], beside?: CanvasNode) {
  if (!ids.length) return
  const anchor = beside && { x: beside.position.x + storedFootprint(beside).width - NODE_RENDER_SAFETY + CANVAS_COLUMN_GAP, y: beside.position.y }
  const positions = planCanvasInsertion(snapshot, new Set(ids), { anchor })
  for (const node of snapshot.nodes) {
    const point = positions.get(node.id)
    if (point) node.position = point
  }
}

export function connectDraftAssets(snapshot: CanvasSnapshot, drafts: CanvasNode[]) {
  if (drafts.some(n => n.kind === 'video' && n.prompt?.includes('@[asset:'))) {
    Object.assign(snapshot, materializeShotBlockingEdges(snapshot.nodes, snapshot.edges, new Set(drafts.map(n => n.id))))
  }
}

/** Preserve explicit coordinates. The return order and IDs never depend on display order. */
export function addNodes(
  snapshot: CanvasSnapshot,
  specs: NodeSpec[],
  categoryId = snapshot.capabilityCategoryId,
): { snapshot: CanvasSnapshot; ids: string[]; autoIds: string[] } {
  const next = cloneSnapshot(snapshot)
  const drafts = specs.map(createCanvasDraft)
  let shot = nextShotIndex(snapshot.nodes)
  for (const [index, node] of drafts.entries()) {
    const explicit = specs[index].categoryId
    if (explicit !== undefined && (typeof explicit !== 'string' || !explicit ||
        !snapshot.capabilityVisibleCategoryIds?.includes(explicit)))
      throw new Error('未找到指定的可见分类，请先读取分类列表。')
    if (explicit || categoryId) node.categoryId = explicit ?? categoryId
    if (isShotNumberedNode(node)) node.shotIndex = shot++
  }
  next.nodes.push(...drafts)
  const ids = drafts.map(node => node.id)
  const autoIds = ids.filter((_, i) => specs[i].x === undefined && specs[i].y === undefined)
  connectDraftAssets(next, drafts)
  // A single coordinate is a preferred start, not an exact point. Place these
  // first so both explicit and partially specified cards protect their space.
  const partial = drafts.filter((_, i) => (specs[i].x === undefined) !== (specs[i].y === undefined))
  if (partial.length) {
    const fixed = [...snapshot.nodes, ...drafts.filter((_, i) => specs[i].x !== undefined && specs[i].y !== undefined)]
    for (const draft of partial) {
      fixed.push(draft)
      draft.position = planCanvasInsertion({ ...next, nodes: fixed }, new Set([draft.id]), { anchor: draft.position }).get(draft.id)!
    }
  }
  arrangeCanvasDrafts(next, autoIds)
  return { snapshot: next, ids, autoIds }
}

/**
 * 原子创建美术资产组及其图片草稿节点。组与成员关系在同一快照内双向落地，避免 MCP
 * 分多次“建节点→建组→移成员”中途失败留下半成品。所有节点仍是 idle 草稿，不触发生成。
 */
export function addAssetGroups(
  snapshot: CanvasSnapshot,
  specs: AssetGroupSpec[],
): { snapshot: CanvasSnapshot; groups: Array<{ groupId: string; name: string; nodeIds: string[]; parentGroupId?: string }> } {
  const next = cloneSnapshot(snapshot)
  const created: Array<{ groupId: string; name: string; nodeIds: string[]; parentGroupId?: string }> = []
  const categoryFor = (assetType: AssetGroupSpec['assetType']) =>
    assetType === 'character' ? 'cast' : assetType === 'scene' ? 'scene' : 'prop'

  specs.forEach((spec) => {
    const nodes = Array.isArray(spec.nodes) ? spec.nodes.filter(Boolean) : []
    if (!nodes.length) return
    const name = (spec.name || '').trim()
    if (!name) return
    const groupKey = (spec.groupKey || '').trim()
    if (!groupKey) return
    const parentKey = (spec.parentGroup?.key || '').trim()
    const parentName = (spec.parentGroup?.name || '').trim()
    // 场次板必须在同一子画布内同时呈现人物/道具/场景；旧调用仍按原资产分类。
    const categoryId = parentKey && parentName ? 'shots' : categoryFor(spec.assetType)
    let parentGroupId: string | undefined
    if (parentKey && parentName) {
      const existingParent = (next.groups || []).find((group) => group.groupKey === parentKey)
      parentGroupId = existingParent?.id || genId('group')
      const now = Date.now()
      const parent: CanvasGroup = {
        ...(existingParent || {}),
        id: parentGroupId,
        name: parentName,
        categoryId,
        nodeIds: existingParent?.nodeIds || [],
        groupKey: parentKey,
        groupRole: 'scene-board',
        createdAt: existingParent?.createdAt || now,
        updatedAt: now,
      }
      next.groups = existingParent
        ? (next.groups || []).map((candidate) => candidate.id === parentGroupId ? parent : candidate)
        : [...(next.groups || []), parent]
    }
    const existingGroup = (next.groups || []).find((group) => group.groupKey === groupKey)
    const groupId = existingGroup?.id || genId('group')
    const existingIds = new Set(existingGroup?.nodeIds || [])
    const nodeIds: string[] = [...(existingGroup?.nodeIds || [])]

    nodes.forEach((node) => {
      const assetId = (node.assetId || '').trim()
      if (!assetId) return
      const existingNode = next.nodes.find(
        (candidate) => (
          existingIds.has(candidate.id)
          || (Boolean(parentGroupId) && candidate.groupId === parentGroupId)
        ) && candidate.meta?.assetId === assetId,
      )
      const meta: Record<string, unknown> = { ...(existingNode?.meta || {}), ...(node.meta || {}), assetId, groupKey }
      if (node.modelKey) meta.modelKey = node.modelKey
      if (parentGroupId && node.params?.aspect_ratio === undefined) meta.aspect_ratio = '16:9'
      for (const [key, value] of Object.entries(node.params || {})) {
        if (value !== undefined) meta[key] = value
      }
      if (existingNode) {
        Object.assign(existingNode, {
          title: (node.title || '').trim(),
          prompt: node.prompt || '',
          references: [...(node.references || [])],
          categoryId,
          groupId,
          meta,
        })
        if (!nodeIds.includes(existingNode.id)) nodeIds.push(existingNode.id)
        return
      }
      const draft = createCanvasDraft({ ...node, kind: 'image', meta })
      next.nodes.push({ ...draft, categoryId, groupId })
      nodeIds.push(draft.id)
    })
    if (!nodeIds.length) return
    const now = Date.now()
    // 场次板里只有一个节点时，不再制造“节点外面再套一个同名小组”。
    // 单节点直接归属场次父组；达到两个节点时才保留独立资产子组。
    if (parentGroupId && nodeIds.length < 2) {
      const parent = (next.groups || []).find((candidate) => candidate.id === parentGroupId)
      if (parent) {
        parent.nodeIds = [...new Set([...(parent.nodeIds || []), ...nodeIds])]
        parent.updatedAt = now
      }
      next.nodes.forEach((candidate) => {
        if (nodeIds.includes(candidate.id)) candidate.groupId = parentGroupId
      })
      if (existingGroup) {
        next.groups = (next.groups || []).filter((candidate) => candidate.id !== existingGroup.id)
      }
      created.push({ groupId: parentGroupId, name: parentName, nodeIds })
      return
    }
    // When a singleton grows into a subgroup its old direct membership must
    // move with it. A node cannot be owned by both the parent and the child.
    if (parentGroupId) {
      const parent = next.groups?.find(candidate => candidate.id === parentGroupId)
      const members = new Set(nodeIds)
      if (parent) parent.nodeIds = parent.nodeIds.filter(id => !members.has(id))
    }
    const group: CanvasGroup = {
      ...(existingGroup || {}),
      id: groupId,
      name,
      categoryId,
      nodeIds,
      groupKey,
      ...(parentGroupId ? { parentGroupId } : {}),
      createdAt: existingGroup?.createdAt || now,
      updatedAt: now,
    }
    next.groups = existingGroup
      ? (next.groups || []).map((candidate) => candidate.id === groupId ? group : candidate)
      : [...(next.groups || []), group]
    created.push({ groupId, name, nodeIds, ...(parentGroupId ? { parentGroupId } : {}) })
  })

  arrangeCanvasDrafts(next, next.nodes.slice(snapshot.nodes.length).map(n => n.id))
  return { snapshot: next, groups: created }
}

/**
 * 批量连线。order 在该目标原有最大序号后追加，避免删线后与旧边冲突。
 * 与 renderer connectNodes 同一口径（generationCanvasTypes 注释），保住「谁是 character1」。
 * 跳过：端点不存在 / 自环 / 重复（同 source→target 同 mode）。返回新快照 + 新建边 id。
 */
export function connectNodes(
  snapshot: CanvasSnapshot,
  connections: ConnectionSpec[],
  rejections?: readonly (string | null)[],
): { snapshot: CanvasSnapshot; edgeIds: string[]; skipped: Array<{ connection: ConnectionSpec; reason: string }> } {
  const next = cloneSnapshot(snapshot)
  const nodes = new Map(next.nodes.map(node => [node.id, node]))
  const edgeIds: string[] = []
  const skipped: Array<{ connection: ConnectionSpec; reason: string }> = []
  for (const [index, connection] of connections.entries()) {
    const mode = isCanvasEdgeMode(connection.mode) ? connection.mode : 'reference'
    if (!nodes.has(connection.source) || !nodes.has(connection.target)) {
      skipped.push({ connection, reason: '端点节点不存在' })
      continue
    }
    if (connection.source === connection.target) {
      skipped.push({ connection, reason: '不能自连' })
      continue
    }
    const duplicate = next.edges.some(
      (edge) => edge.source === connection.source && edge.target === connection.target && (edge.mode || 'reference') === mode,
    )
    if (duplicate) {
      skipped.push({ connection, reason: '重复连线' })
      continue
    }
    const reason = nodes.get(connection.target)?.locked ? '目标节点已锁定，请先解锁' : rejections?.[index]
    if (reason) {
      skipped.push({ connection, reason })
      continue
    }
    const order = nextEdgeOrderForTarget(next.edges, connection.target)
    const id = genId('edge')
    edgeIds.push(id)
    next.edges.push({ id, source: connection.source, target: connection.target, mode, order })
  }
  return { snapshot: next, edgeIds, skipped }
}

/** 改节点提示词（可选改标题）。节点不存在则原样返回（changed=false）。 */
export function setNodePrompt(
  snapshot: CanvasSnapshot,
  nodeId: string,
  prompt: string,
  title?: string,
): { snapshot: CanvasSnapshot; changed: boolean } {
  const index = snapshot.nodes.findIndex((node) => node.id === nodeId)
  if (index < 0) return { snapshot, changed: false }
  const next = cloneSnapshot(snapshot)
  const original = snapshot.nodes[index]
  // A body edit must not replace an independent instruction typed under the document.
  const keepInstruction = original.kind === 'text' && original.contentJson != null
    && canvasNodeText(original) !== (original.prompt ?? '')
  next.nodes[index] = {
    ...next.nodes[index],
    ...(!keepInstruction && { prompt }),
    ...(next.nodes[index].kind === 'text' ? { contentJson: { type: 'doc', content: markdownToTiptapContent(prompt) } } : {}),
    ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
  }
  if (next.nodes[index].kind==='video' && prompt!==snapshot.nodes[index].prompt)
    Object.assign(next,materializeShotBlockingEdges(next.nodes,next.edges,new Set([nodeId])))
  return { snapshot: next, changed: true }
}

/** Save the authored mention while the asset is still queued. A video can resolve the file by node ID once ready. */
export function writeGeneratedAssetReferences(snapshot: CanvasSnapshot, asset: CanvasNode, reference: GeneratedAssetReference): CanvasSnapshot {
  const canvasId = snapshot.capabilityCanvasId ?? 'legacy'
  const name = reference.name.trim()
  const file = (asset.result as { url?: string } | undefined)?.url
  for (const id of new Set(reference.nodeIds)) {
    const target = snapshot.nodes.find(item => item.id === id)
    if (!target || target.id === asset.id) throw new Error(`请核对本画布使用该资产的提示词节点：${id}`)
    const bindings = Array.isArray(target.meta?.videoAssetBindings) ? target.meta.videoAssetBindings : []
    const named = bindings.filter(b => b?.name === name || b?.tag === name)
    const files = [file, ...named.map(b => b.imageUrl)].filter((url): url is string => typeof url === 'string')
    const prompt = upsertPromptAssetReference(target.prompt ?? '', name, reference.description, files)
    const pinned = named.some(b => b.imageUrl || (typeof b.id === 'string' && b.id.includes(':image:')) || (b.nodeId && b.canvasId === canvasId))
    const bind = target.kind === 'video' && !pinned
    if (prompt === target.prompt && !bind) continue
    if (target.locked) throw new Error(`提示词节点已锁定：${target.title || id}`)
    snapshot = setNodePrompt(snapshot, id, prompt).snapshot
    if (bind) {
      const saved = snapshot.nodes.find(item => item.id === id)!
      const stableId = asset.meta?.dramaAssetId || asset.meta?.assetId
      const binding = { id: typeof stableId === 'string' ? stableId : 'node:' + canvasId + ':' + asset.id,
        name, tag: name, canvasId, nodeId: asset.id }
      saved.meta = { ...saved.meta, videoAssetBindings: [...bindings.filter(b => !named.includes(b)), binding] }
    }
  }
  return snapshot
}

/** 删节点 + 其关联边（入边出边都删，避免悬挂边）。返回新快照 + 实删 id。 */
export function deleteNodes(
  snapshot: CanvasSnapshot,
  nodeIds: string[],
): { snapshot: CanvasSnapshot; deleted: string[] } {
  const targetSet = new Set(nodeIds)
  const deleted = snapshot.nodes.filter((node) => targetSet.has(node.id)).map((node) => node.id)
  if (!deleted.length) return { snapshot, deleted: [] }
  const next = cloneSnapshot(snapshot)
  const remaining = removeCanvasNodes(next.nodes, next.edges, deleted, next.capabilityCanvasId)
  next.edges = remaining.edges
  const removed = new Set(deleted)
  next.nodes = next.capabilityCanvasId ? remaining.nodes.map(node =>
    releaseDeletedVideoBindings(node, row => row.canvasId === next.capabilityCanvasId && removed.has(row.nodeId))) : remaining.nodes
  next.groups = next.groups?.map(group => ({
    ...group, nodeIds: group.nodeIds.filter(id => !targetSet.has(id)),
    ...(Array.isArray(group.inputLinks) && { inputLinks: group.inputLinks.filter(link => !removed.has(link?.sourceNodeId)) }),
    ...(Array.isArray(group.outputLinks) && { outputLinks: group.outputLinks.filter(link => !removed.has(link?.targetNodeId)) }),
  }))
  if (next.selectedNodeIds) next.selectedNodeIds = next.selectedNodeIds.filter((id) => !targetSet.has(id))
  return { snapshot: next, deleted }
}
