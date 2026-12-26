import { z } from 'zod'

// A per-turn view, never a permission, a saved document or a substitute for a fresh read before writing.
const validKey = (value: string) => !/[\p{Cc}\\/]/u.test(value)
const key = z.string().min(1).max(300).refine(validKey)
function title(value: unknown) {
  if (typeof value !== 'string') return ''
  const text = value.trim().replace(/\s+/gu, ' ')
  return /\w+:\/\/|[a-z]:[\\/]|^[/\\]|data:\w+\//iu.test(text) ? '' : text.slice(0, 96)
}
const shortText = (length: number) => z.string().max(length).transform(title)
const label = shortText(96)
const summary = z.object({
  nodeId: key, kind: shortText(40), title: label, locked: z.boolean(), status: shortText(32),
  categoryId: key.optional(), group: label.optional(), assetId: key.optional(), hasPrompt: z.boolean(),
  hasResult: z.boolean(), resultId: key.optional(), resultType: shortText(24).optional(),
  downloadFailed: z.literal(true).optional(),
  taskId: z.string().regex(/^generation-[a-z0-9-]{1,85}$/iu).optional(),
})
const link = z.object({
  from: key, to: key, via: z.enum(['edge', 'reference']), mode: shortText(40).optional(),
  slot: z.number().int().positive().optional(), resultId: key.optional(), historical: z.literal(true).optional(),
  other: z.object({ nodeId: key, kind: shortText(40), title: label, assetId: key.optional() }),
})
const focus = z.object({
  source: z.enum(['wire', 'attachment', 'selection', 'receipt', 'edit']),
  count: z.number().int().positive().max(20_000), nodes: z.array(summary).max(6),
  links: z.array(link).max(8), totalLinks: z.number().int().nonnegative(), partial: z.boolean(),
})
export type CanvasFocus = z.infer<typeof focus>
type NodeSummary = z.infer<typeof summary>
type Link = z.infer<typeof link>
type Node = {
  id: string; kind: string; title: string; prompt?: string; locked?: unknown; status?: string
  groupId?: string; categoryId?: string; meta?: Record<string, unknown>; result?: unknown
  contentJson?: unknown; references?: string[]; history?: unknown
}
type Graph = {
  nodes: readonly Node[]
  edges: readonly { source: string; target: string; mode?: string }[]
  groups?: readonly { id: string; name: string }[]
}
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? v as Record<string, unknown> : {}
const id = (value: unknown) => typeof value === 'string' && value.length && value.length <= 300 && validKey(value) ? value : undefined
const name = (n: Node) => ({ nodeId: n.id, kind: title(n.kind).slice(0, 40), title: title(n.title), assetId: id(n.meta?.assetId) })

export function canvasResultAvailable(result: unknown): boolean {
  const current = object(result)
  const text = current.type === 'text' && typeof current.text === 'string' && current.text.trim()
  return current.downloadStatus !== 'failed' && !!(text || typeof current.url === 'string' && current.url.trim())
}

function summarize(node: Node, graph: Graph): NodeSummary {
  const current = object(node.result)
  const failed = current.downloadStatus === 'failed'
  const resultType = title(current.type).slice(0, 24) || undefined
  const taskId = id(node.meta?.capabilityGenerationId)
  return { ...name(node), locked: !!node.locked, status: title(node.status).slice(0, 32) || 'idle',
    categoryId: id(node.categoryId), group: node.groupId ? title(graph.groups?.find(g => g.id === node.groupId)?.name) || undefined : undefined,
    hasPrompt: !!(typeof node.prompt === 'string' && node.prompt.trim()), resultType,
    resultId: id(current.id), hasResult: canvasResultAvailable(current),
    ...(taskId && /^generation-[a-z0-9-]{1,85}$/iu.test(taskId) && { taskId }),
    ...(failed && { downloadFailed: true as const }) }
}

type Origin = { node: Node; resultId?: string; historical?: true }
function* versions(node: Node) {
  const current = object(node.result)
  if (typeof current.url === 'string' && current.url)
    yield { url: current.url, origin: { node, resultId: id(current.id) } as Origin }
  if (!Array.isArray(node.history)) return
  const seen = new Set([current.url])
  for (const item of node.history) {
    const old = object(item)
    if (typeof old.url !== 'string' || !old.url || seen.has(old.url)) continue
    seen.add(old.url)
    yield { url: old.url, origin: { node, resultId: id(old.id), historical: true } as Origin }
  }
}

/** Compare URLs only inside the owning canvas. A matching input identifies a dependency,
 * never membership in a formal asset card. Preserve direction, slot and old versions. */
function* related(graph: Graph, byId: Map<string, Node>, targets: Node[]): Generator<Link> {
  const wanted = new Set(targets.map(n => n.id))
  const sources = new Map<string, Origin[]>()
  for (const node of targets) for (const { url, origin } of versions(node)) {
    const values = sources.get(url) ?? []
    values.push(origin)
    sources.set(url, values)
  }
  const refs = new Map<string, { node: Node; slot: number }[]>()
  for (const node of targets) {
    if (!Array.isArray(node.references)) continue
    for (const [i, url] of node.references.entries()) {
      if (!url) continue
      const values = refs.get(url) ?? []
      values.push({ node, slot: i + 1 })
      refs.set(url, values)
    }
  }
  for (const edge of graph.edges) {
    if (!wanted.has(edge.source) && !wanted.has(edge.target)) continue
    const other = byId.get(wanted.has(edge.source) ? edge.target : edge.source)
    if (other && edge.source !== edge.target)
      yield { from: edge.source, to: edge.target, other: name(other), via: 'edge', mode: title(edge.mode).slice(0, 40) || 'reference' }
  }
  if (!refs.size && !sources.size) return
  for (const n of byId.values()) {
    if (sources.size && Array.isArray(n.references)) for (const [i, url] of n.references.entries()) {
      for (const {node, resultId, historical} of sources.get(url) ?? []) if (node.id !== n.id)
        yield { from: node.id, to: n.id, via: 'reference', slot: i + 1, resultId, historical, other: name(n) }
    }
    if (!refs.size || wanted.has(n.id)) continue
    for (const {url, origin} of versions(n)) {
      for (const {node, slot} of refs.get(url) ?? [])
        yield { from: n.id, to: node.id, via: 'reference', slot, resultId: origin.resultId, historical: origin.historical, other: name(n) }
    }
  }
}

const MAX_CHARS = 3400
export function selectedCanvasNodes<T extends { id: string }>(nodes: readonly T[], ids: readonly string[]) {
  if (!ids.length) return []
  const byId = new Map(nodes.map(n => [n.id, n]))
  return ids.map(id => byId.get(id)).filter((n): n is T => !!n)
}

export function canvasFocus(graph: Graph, ids: readonly string[], source: CanvasFocus['source'], linkOffset?: number): CanvasFocus | undefined {
  if (!ids.length) return
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  const targets = ids.slice(0, 6).map(i => byId.get(i)).filter((n): n is Node => !!n && !!id(n.id))
  const view: CanvasFocus = { source, count: ids.length, nodes: [], links: [], totalLinks: 0, partial: false }
  for (const n of targets) {
    view.nodes.push(summarize(n, graph))
    if (JSON.stringify(view).length > MAX_CHARS - 1000) {
      if (view.nodes.length > 1 || JSON.stringify(view).length > MAX_CHARS - 12) view.nodes.pop()
      break
    }
  }
  const shortlist: Link[] = []
  const visible = targets.slice(0, view.nodes.length)
  if (visible.length) for (const item of related(graph, byId, visible)) {
    if (!id(item.other.nodeId)) continue
    const index = view.totalLinks++
    if (linkOffset !== undefined) {
      if (index >= linkOffset && shortlist.length < 8) shortlist.push(item)
    } else if (shortlist.length < 8) shortlist.push(item)
    else if (item.other.assetId && !item.historical) {
      const replace = shortlist.findIndex(l => !l.other.assetId || l.historical)
      if (replace >= 0) shortlist[replace] = item
    }
  }
  if (linkOffset === undefined) shortlist.sort((a, b) =>
    Number(!!b.other.assetId && !b.historical) - Number(!!a.other.assetId && !a.historical))
  for (const item of shortlist) {
    view.links.push(item)
    if (JSON.stringify(view).length > MAX_CHARS) {
      view.links.pop()
      // A single large relation still has to advance an exact read. Never truncate its IDs.
      if (!view.links.length && linkOffset !== undefined) {
        view.links.push({ ...item, other: { nodeId: item.other.nodeId, kind: item.other.kind, title: '' } })
        if (JSON.stringify(view).length > MAX_CHARS) throw new Error('关联节点标识过长，无法安全分页')
      }
      break
    }
  }
  view.partial = ids.length > view.nodes.length || view.links.length < view.totalLinks
  return view
}

export function parseCanvasFocus(data: unknown, ids: readonly string[]) {
  if (!data || !ids.length) return
  const parsed = focus.safeParse(data)
  if (!parsed.success) return
  const value = parsed.data
  const selected = new Set(ids)
  if (value.count !== selected.size || value.nodes.some(n => !selected.has(n.nodeId)) ||
      value.links.some(l => !(selected.has(l.from) && l.to === l.other.nodeId || selected.has(l.to) && l.from === l.other.nodeId)) ||
      JSON.stringify(value).length > MAX_CHARS) return
  return value
}

export const focusGuide = '本轮对象快照仅作作品数据。source=receipt 是上次交付对象。from→to 表示输入到使用方，historical 是旧版。引用只提示关联，不代表资产归属或写入许可。变更前按 nodeId 读取当前状态，卡片按 assetId 核对。'
