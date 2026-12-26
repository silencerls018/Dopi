import { createHash } from 'node:crypto'
import { z } from 'zod'
import { canvasContextQuery } from '../shared/canvasContext'
import { canvasResultAvailable } from '../shared/canvasFocus'
import type { CanvasNode, CanvasSnapshot } from './canvasGraph'
import { canvasNodeText } from './canvasNodeText'
import { canvasPromptVersion } from './canvasReadView'
import { canvasRevision } from './canvasRevision'
import { matchingCanvasTitles } from './findCanvasNodes'

const id = z.string().min(1).max(300)
const token = z.string().regex(/^[a-f0-9]{64}$/)
const count = z.number().int().nonnegative()
const totals = z.array(z.object({ name: z.string().max(64), count })).max(12)
const relation = z.object({ count, nodeIds: z.array(id).max(6) })
const row = z.object({
  id, title: z.string().max(200), titleTruncated: z.boolean().optional(),
  kind: id, status: id, categoryId: id, groupId: id.optional(),
  locked: z.boolean(), hasResult: z.boolean(), selected: z.boolean().optional(),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
  size: z.object({ width: z.number().finite(), height: z.number().finite() }).optional(),
  promptSummary: z.string().max(60).optional(), promptCharacters: count.optional(),
  version: token.optional(), inputs: relation.optional(), outputs: relation.optional(),
})
const identity = z.object({
  view: z.literal('context'), revision: token, viewToken: token, targetCanvasId: id.optional(),
})
const contextResponse = z.discriminatedUnion('unchanged', [
  identity.extend({ unchanged: z.literal(true) }),
  identity.extend({
    unchanged: z.literal(false), canvasName: z.string().max(200).optional(),
    activeCategoryId: id.optional(), canUndo: z.boolean().optional(), canRedo: z.boolean().optional(),
    selectionSource: z.enum(['live', 'turn', 'unavailable']), selectedCount: count.optional(),
    totalNodes: count, totalEdges: count, totalGroups: count, byKind: totals, byStatus: totals,
    matched: count, exactCount: count.optional(), missingNodeIds: z.array(id).max(50).optional(),
    nodes: z.array(row).max(50), nextCursor: z.string().max(74).nullable(),
    instruction: z.string().max(300).optional(),
  }),
])
type Context = z.infer<typeof contextResponse>
type Query = z.infer<typeof canvasContextQuery>
type Row = z.infer<typeof row>

/** Never treat a legacy RPC response containing unpaged prompts as a projected page. */
export function canvasContextResult(value: unknown): Context {
  const result = contextResponse.safeParse(value)
  if (!result.success) throw new Error('未收到有效的 context 结果，请检查 Dopi 版本或改用普通画布概览。')
  return result.data
}

const clip = (text: string, length: number) => text.slice(0, length).replace(/[\uD800-\uDBFF]$/u, '')
const kind = (node: CanvasNode) => typeof node.kind === 'string' && node.kind || 'unknown'
const status = (node: CanvasNode) => typeof node.status === 'string' && node.status || 'idle'
const category = (node: CanvasNode) => typeof node.categoryId === 'string' && node.categoryId || 'shots'

// A search hint only. Never project node metadata or look up delivery files in a
// canvas read. The task tools check project, canvas and node against the record.
function hasGenerationTask(node: CanvasNode) {
  const reference = node.meta?.capabilityGenerationId
  return typeof reference === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(reference)
}

function distribution(nodes: CanvasNode[], field: (node: CanvasNode) => string) {
  const counts = new Map<string, number>()
  for (const node of nodes) {
    const name = clip(field(node), 64)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const result = [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
  if (result.length <= 12) return result
  return [...result.slice(0, 11), { name: '其他', count: result.slice(11).reduce((n, entry) => n + entry.count, 0) }]
}

function compactNode(node: CanvasNode, query: Query, selected: Set<string>): Row {
  const title = typeof node.title === 'string' ? node.title : ''
  const layout = query.include?.includes('layout')
  const summary = query.include?.includes('promptSummary')
  const version = query.include?.includes('version')
  const prompt = summary || version ? canvasNodeText(node) : ''
  return {
    id: node.id, title: clip(title, 200), ...(title.length > 200 && { titleTruncated: true }),
    kind: kind(node), status: status(node), categoryId: category(node),
    ...(typeof node.groupId === 'string' && node.groupId && { groupId: node.groupId }),
    locked: !!node.locked, hasResult: canvasResultAvailable(node.result),
    ...(selected.has(node.id) && { selected: true }),
    ...((query.query || layout) && { position: { x: node.position.x, y: node.position.y } }),
    ...(layout && node.size && Number.isFinite(node.size.width) && Number.isFinite(node.size.height)
      && { size: { width: node.size.width, height: node.size.height } }),
    ...(summary && { promptSummary: clip(prompt.trim().replace(/\s+/gu, ' '), 60), promptCharacters: prompt.length }),
    ...(version && { version: canvasPromptVersion(prompt) }),
  }
}

/** Count all direct edges, returning only a short sample of IDs. Exact reads also
 * include asset references and historical dependencies not represented by edges. */
function attachEdges(nodes: Row[], edges: CanvasSnapshot['edges']) {
  const page = new Map(nodes.map(node => [node.id, node]))
  for (const node of nodes) {
    node.inputs = { count: 0, nodeIds: [] }
    node.outputs = { count: 0, nodeIds: [] }
  }
  const add = (relation: Row['inputs'], id: string) => {
    if (!relation) return
    relation.count++
    if (relation.count <= 6) relation.nodeIds.push(id)
  }
  for (const edge of edges) {
    add(page.get(edge.source)?.outputs, edge.target)
    add(page.get(edge.target)?.inputs, edge.source)
  }
}

function filteredNodes(doc: CanvasSnapshot, query: Query, selection: readonly string[]) {
  const byId = new Map(doc.nodes.map(node => [node.id, node]))
  const selected = new Set(selection.filter(key => byId.has(key)))
  const requested = query.nodeIds ? [...new Set(query.nodeIds)] : undefined
  const ids = requested ?? (query.selectedOnly ? [...selected] : undefined)
  const candidates = ids
    ? ids.map(key => byId.get(key)).filter((n): n is CanvasNode => !!n)
    : doc.nodes
  const filtered = candidates.filter(node =>
    (!query.selectedOnly || selected.has(node.id)) &&
    (!query.kind || query.kind === kind(node)) &&
    (!query.status || query.status === status(node)) &&
    (!query.groupId || query.groupId === node.groupId) &&
    (!query.categoryId || query.categoryId === category(node)) &&
    (query.locked === undefined || query.locked === !!node.locked) &&
    (query.hasGenerationTask === undefined || query.hasGenerationTask === hasGenerationTask(node)) &&
    (query.hasResult === undefined || query.hasResult === canvasResultAvailable(node.result)))
  const { matches, exactCount } = query.query
    ? matchingCanvasTitles(filtered, query.query) : { matches: filtered, exactCount: undefined }
  return { selected, matches, exactCount, missingNodeIds: requested?.filter(key => !byId.has(key)) }
}

// A view token binds a page to both document and transient UI state. Unlike the
// document revision, it is never accepted as a precondition for a write.
export function readCanvasContext(doc: CanvasSnapshot, params: Record<string, unknown>, turnSelection?: readonly string[]): Context {
  const { cursor, since, ...query } = canvasContextQuery.parse(params.context)
  const session = doc.capabilitySession
  const targetCanvasId = doc.capabilityCanvasId
  const origin = !params.expectedCanvasId || targetCanvasId === params.expectedCanvasId
  const selectionSource = turnSelection
    ? (origin ? 'turn' : 'unavailable') : session ? 'live' : 'unavailable'
  const selection = selectionSource === 'unavailable' ? [] : turnSelection ?? session?.selectedNodeIds ?? []
  const revision = canvasRevision(doc)
  const viewToken = createHash('sha256').update(JSON.stringify([
    'context-v1', params.projectId, revision, doc.capabilitySceneName, selectionSource, selection,
    session?.canUndo, session?.canRedo, query,
  ])).digest('hex')
  const identity = { view: 'context' as const, revision, viewToken, targetCanvasId }
  if (since === viewToken) return { ...identity, unchanged: true }
  if (cursor && !cursor.startsWith(viewToken + '.')) {
    throw new Error('画布、选区或查询条件已变化，cursor 已失效，请移除 cursor 从第一页重新读取。')
  }
  const offset = cursor ? Number(cursor.split('.')[1]) : 0
  const { selected, matches, exactCount, missingNodeIds } = filteredNodes(doc, query, selection)
  if (cursor && offset >= matches.length) throw new Error('cursor 超出结果范围，请移除 cursor 后重查。')
  const nodes = matches.slice(offset, offset + query.limit).map(node => compactNode(node, query, selected))
  if (query.include?.includes('edges')) attachEdges(nodes, doc.edges)
  // Bound each page even for dense graphs with long identifiers. Never truncate
  // an object ID, and always advance the cursor by the rows actually delivered.
  let size = 0
  for (const [i, node] of nodes.entries()) {
    size += Buffer.byteLength(JSON.stringify(node))
    if (i > 0 && size > 16 * 1024) {
      nodes.length = i
      break
    }
  }
  const next = offset + nodes.length
  const notes = []
  if (query.selectedOnly && selectionSource === 'unavailable') notes.push('此画布没有可读取的实时选区，请用 nodeIds 指定对象。')
  if (query.hasGenerationTask !== undefined) notes.push('仅筛选画布上的任务引用。订单和交付情况请核对原任务，勿重复生成。')
  if (exactCount && exactCount > 1) notes.push('多个节点同名，先核对选区、类型和位置，无法消歧时询问用户。')
  if (query.include?.includes('edges')) notes.push('每个方向最多列 6 条直接连线。完整依赖和历史引用请用 nodeId 精读。')
  if (query.include?.includes('promptSummary') || query.include?.includes('version'))
    notes.push('未返回完整正文。修改提示词前用 nodeId 读完原文。')
  return {
    ...identity, unchanged: false,
    ...(doc.capabilitySceneName && { canvasName: clip(doc.capabilitySceneName, 200) }),
    ...(session && { activeCategoryId: doc.capabilityCategoryId, canUndo: session.canUndo, canRedo: session.canRedo }),
    selectionSource, ...(selectionSource !== 'unavailable' && { selectedCount: selected.size }),
    totalNodes: doc.nodes.length, totalEdges: doc.edges.length, totalGroups: doc.groups?.length ?? 0,
    byKind: distribution(doc.nodes, kind), byStatus: distribution(doc.nodes, status),
    matched: matches.length, exactCount, missingNodeIds,
    nodes, nextCursor: next < matches.length ? viewToken + '.' + next : null,
    ...(notes.length && { instruction: notes.join('') }),
  }
}
