// 画布整理布局。纯函数，只计算坐标：
// - type：媒体大类 → 语义子类的稳定网格，适合素材盘点。
// - flow：引用源 → 中间结果 → 最终产物的从左到右分层图，适合阅读生成流程。
//
// 两种模式都使用节点真实足迹，保证不同尺寸节点不重叠；调用层统一负责撤销、持久化和动画。
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { tidyNodeGrid } from './tidyNodeGrid'
import type { GenerationCanvasNode, GenerationNodeKind, GenerationResultType } from '../model/generationCanvasTypes'

export type TidyLayoutMode = 'type' | 'flow'

export type TidyNode = Pick<GenerationCanvasNode, 'prompt' | 'categoryId' | 'renderKind'> & {
  id: string
  kind: GenerationNodeKind
  position: { x: number; y: number }
  size?: { width: number; height: number }
  shotIndex?: number
  derivedFrom?: string
  regeneratedFrom?: string
  result?: { type: GenerationResultType; createdAt: number }
  runs?: Array<{ startedAt: number; updatedAt: number; completedAt?: number }>
  meta?: {
    sourceNodeId?: unknown
    visualTag?: unknown
    audioTag?: unknown
    createdAt?: unknown
  } & Record<string, unknown>
}

export type TidyEdge = { source: string; target: string }

type Point = { x: number; y: number }
type Size = { width: number; height: number }

const ORIGIN_X = 160
const ORIGIN_Y = 160
const MAJOR_LANE_GAP = 112
const SUBGROUP_GAP = 48
const COLUMN_GAP = 140

function footprint(node: TidyNode): Size {
  return getGenerationNodeFootprintSize(node.kind, node.size, node)
}

function stablePositionCompare(a: TidyNode, b: TidyNode): number {
  return a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id)
}

function nodeCreatedAt(node: TidyNode): number {
  if (Number.isFinite(node.result?.createdAt)) return node.result!.createdAt
  const runTimes = (node.runs ?? [])
    .flatMap((run) => [run.completedAt, run.updatedAt, run.startedAt])
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (runTimes.length > 0) return Math.max(...runTimes)
  return typeof node.meta?.createdAt === 'number' && Number.isFinite(node.meta.createdAt)
    ? node.meta.createdAt
    : Number.POSITIVE_INFINITY
}

function layoutWidthFor(nodes: readonly TidyNode[], targetAspect: number): number {
  const aspect = Math.min(4, Math.max(0.8, targetAspect || 1.6))
  let totalArea = 0
  let widest = 0
  for (const node of nodes) {
    const size = footprint(node)
    totalArea += size.width * size.height
    widest = Math.max(widest, size.width)
  }
  return Math.max(widest, Math.sqrt(totalArea * aspect))
}

function flowGrid(
  items: readonly TidyNode[],
  startY: number,
  layoutWidth: number,
  result: Map<string, Point>,
): number {
  const grid = tidyNodeGrid(items, layoutWidth)
  for (const [id, position] of grid.positions) {
    result.set(id, { x: Math.round(ORIGIN_X + position.x), y: Math.round(startY + position.y) })
  }
  return startY + grid.height
}

type MediaLane = 'image' | 'video' | 'audio' | 'text' | 'other'

function mediaLane(node: TidyNode): MediaLane {
  const resultType = node.result?.type
  if (resultType === 'image' || resultType === 'video' || resultType === 'audio' || resultType === 'text') {
    return resultType
  }
  if (node.kind === 'video') return 'video'
  if (node.kind === 'audio') return 'audio'
  if (node.kind === 'text' || node.kind === 'shot' || node.kind === 'output') return 'text'
  if (['character', 'scene', 'image', 'keyframe', 'panorama', 'whiteboard', 'asset'].includes(node.kind)) {
    return 'image'
  }
  return 'other'
}

function subgroup(node: TidyNode, lane: MediaLane): string {
  if (lane === 'image') {
    const tag = node.meta?.visualTag
    if (tag === 'character' || node.kind === 'character') return '01-character'
    if (tag === 'scene' || node.kind === 'scene' || node.kind === 'panorama') return '02-scene'
    if (tag === 'prop') return '03-prop'
    if (node.kind === 'keyframe' || node.shotIndex !== undefined) return '04-frame'
    return '05-other'
  }
  if (lane === 'audio') {
    if (node.meta?.audioTag === 'voice') return '01-voice'
    if (node.meta?.audioTag === 'music') return '03-music'
    return '02-other'
  }
  if (lane === 'text') {
    if (node.kind === 'text') return '01-text'
    if (node.kind === 'shot') return '02-shot'
    return '03-output'
  }
  return '01-all'
}

function parentIdFor(node: TidyNode, idSet: ReadonlySet<string>): string | null {
  const candidates = [node.regeneratedFrom, node.derivedFrom, node.meta?.sourceNodeId]
  return candidates.find((value): value is string => typeof value === 'string' && value !== node.id && idSet.has(value)) ?? null
}

function familyInfo(nodes: readonly TidyNode[]): Map<string, { root: string; depth: number }> {
  const idSet = new Set(nodes.map((node) => node.id))
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const result = new Map<string, { root: string; depth: number }>()
  for (const node of nodes) {
    let current = node
    let depth = 0
    const seen = new Set<string>()
    while (!seen.has(current.id)) {
      seen.add(current.id)
      const parentId = parentIdFor(current, idSet)
      const parent = parentId ? nodeById.get(parentId) : undefined
      if (!parent) break
      current = parent
      depth += 1
    }
    result.set(node.id, { root: current.id, depth })
  }
  return result
}

function typeItemCompare(
  a: TidyNode,
  b: TidyNode,
  family: ReadonlyMap<string, { root: string; depth: number }>,
  nodeById: ReadonlyMap<string, TidyNode>,
): number {
  const af = family.get(a.id) ?? { root: a.id, depth: 0 }
  const bf = family.get(b.id) ?? { root: b.id, depth: 0 }
  const ar = nodeById.get(af.root) ?? a
  const br = nodeById.get(bf.root) ?? b
  const aShot = ar.shotIndex ?? Number.POSITIVE_INFINITY
  const bShot = br.shotIndex ?? Number.POSITIVE_INFINITY
  if (aShot !== bShot) return aShot - bShot
  const aRootTime = nodeCreatedAt(ar)
  const bRootTime = nodeCreatedAt(br)
  if (aRootTime !== bRootTime) return aRootTime - bRootTime
  const rootPosition = stablePositionCompare(ar, br)
  if (rootPosition !== 0) return rootPosition
  if (af.root === bf.root && af.depth !== bf.depth) return af.depth - bf.depth
  const aTime = nodeCreatedAt(a)
  const bTime = nodeCreatedAt(b)
  return (aTime !== bTime ? aTime - bTime : 0) || stablePositionCompare(a, b)
}

function tidyByType(nodes: readonly TidyNode[], targetAspect: number): Map<string, Point> {
  const result = new Map<string, Point>()
  if (nodes.length === 0) return result
  const lanes: MediaLane[] = ['image', 'video', 'audio', 'text', 'other']
  const family = familyInfo(nodes)
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const buckets = new Map<string, TidyNode[]>()
  for (const node of nodes) {
    const lane = mediaLane(node)
    const familyRoot = nodeById.get(family.get(node.id)?.root ?? '')
    const key = `${lane}:${subgroup(familyRoot && mediaLane(familyRoot) === lane ? familyRoot : node, lane)}`
    buckets.set(key, [...(buckets.get(key) ?? []), node])
  }
  const layoutWidth = layoutWidthFor(nodes, targetAspect)
  let y = ORIGIN_Y
  let wroteMajorLane = false
  for (const lane of lanes) {
    const keys = [...buckets.keys()].filter((key) => key.startsWith(`${lane}:`)).sort()
    if (keys.length === 0) continue
    if (wroteMajorLane) y += MAJOR_LANE_GAP
    for (let index = 0; index < keys.length; index += 1) {
      const items = buckets.get(keys[index])!
      items.sort((a, b) => typeItemCompare(a, b, family, nodeById))
      y = flowGrid(items, y, layoutWidth, result)
      if (index < keys.length - 1) y += SUBGROUP_GAP
    }
    wroteMajorLane = true
  }
  return result
}

function buildDependencyEdges(nodes: readonly TidyNode[], edges: readonly TidyEdge[]): TidyEdge[] {
  const idSet = new Set(nodes.map((node) => node.id))
  const seen = new Set<string>()
  const result: TidyEdge[] = []
  const add = (source: string, target: string) => {
    if (source === target || !idSet.has(source) || !idSet.has(target)) return
    const key = `${source}\u0000${target}`
    if (seen.has(key)) return
    seen.add(key)
    result.push({ source, target })
  }
  for (const edge of edges) add(edge.source, edge.target)
  for (const node of nodes) {
    const parentId = parentIdFor(node, idSet)
    if (parentId) add(parentId, node.id)
  }
  return result
}

function stronglyConnectedComponents(
  nodeIds: readonly string[],
  outgoing: ReadonlyMap<string, readonly string[]>,
): string[][] {
  let nextIndex = 0
  const indexById = new Map<string, number>()
  const lowById = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const components: string[][] = []
  const visit = (nodeId: string) => {
    indexById.set(nodeId, nextIndex)
    lowById.set(nodeId, nextIndex)
    nextIndex += 1
    stack.push(nodeId)
    onStack.add(nodeId)
    for (const targetId of outgoing.get(nodeId) ?? []) {
      if (!indexById.has(targetId)) {
        visit(targetId)
        lowById.set(nodeId, Math.min(lowById.get(nodeId)!, lowById.get(targetId)!))
      } else if (onStack.has(targetId)) {
        lowById.set(nodeId, Math.min(lowById.get(nodeId)!, indexById.get(targetId)!))
      }
    }
    if (lowById.get(nodeId) !== indexById.get(nodeId)) return
    const component: string[] = []
    while (stack.length > 0) {
      const member = stack.pop()!
      onStack.delete(member)
      component.push(member)
      if (member === nodeId) break
    }
    components.push(component)
  }
  for (const nodeId of nodeIds) if (!indexById.has(nodeId)) visit(nodeId)
  return components
}

function reorderLayer(
  layer: TidyNode[],
  related: ReadonlyMap<string, readonly string[]>,
  order: ReadonlyMap<string, number>,
): void {
  const barycenter = (node: TidyNode): number | null => {
    const values = (related.get(node.id) ?? []).map((id) => order.get(id)).filter((value): value is number => value !== undefined)
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  }
  layer.sort((a, b) => {
    const av = barycenter(a)
    const bv = barycenter(b)
    if (av !== null && bv !== null && av !== bv) return av - bv
    if (av !== null && bv === null) return -1
    if (av === null && bv !== null) return 1
    return stablePositionCompare(a, b)
  })
}

function tidyByFlow(nodes: readonly TidyNode[], edges: readonly TidyEdge[], targetAspect: number): Map<string, Point> {
  const result = new Map<string, Point>()
  if (nodes.length === 0) return result
  const dependencies = buildDependencyEdges(nodes, edges)
  const incoming = new Map<string, string[]>()
  const outgoing = new Map<string, string[]>()
  for (const edge of dependencies) {
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source])
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target])
  }
  const connectedIds = new Set<string>()
  for (const edge of dependencies) {
    connectedIds.add(edge.source)
    connectedIds.add(edge.target)
  }
  const connectedNodes = nodes.filter((node) => connectedIds.has(node.id))
  const orphanNodes = nodes.filter((node) => !connectedIds.has(node.id)).sort(stablePositionCompare)
  if (connectedNodes.length === 0) return tidyByType(orphanNodes, targetAspect)

  // 先把循环引用折叠成一个组件，再对组件 DAG 分层；坏数据中的环不会造成递归或无限右移。
  const components = stronglyConnectedComponents(connectedNodes.map((node) => node.id), outgoing)
  const componentByNode = new Map<string, number>()
  components.forEach((component, index) => component.forEach((nodeId) => componentByNode.set(nodeId, index)))
  const componentOutgoing = new Map<number, Set<number>>()
  const componentIncoming = new Map<number, Set<number>>()
  for (const edge of dependencies) {
    const source = componentByNode.get(edge.source)
    const target = componentByNode.get(edge.target)
    if (source === undefined || target === undefined || source === target) continue
    if (!componentOutgoing.has(source)) componentOutgoing.set(source, new Set())
    if (!componentIncoming.has(target)) componentIncoming.set(target, new Set())
    componentOutgoing.get(source)!.add(target)
    componentIncoming.get(target)!.add(source)
  }
  const indegree = new Map(components.map((_, index) => [index, componentIncoming.get(index)?.size ?? 0]))
  const rank = new Map(components.map((_, index) => [index, 0]))
  const queue = components.map((_, index) => index).filter((index) => indegree.get(index) === 0)
  while (queue.length > 0) {
    queue.sort((a, b) => a - b)
    const component = queue.shift()!
    for (const target of componentOutgoing.get(component) ?? []) {
      rank.set(target, Math.max(rank.get(target) ?? 0, (rank.get(component) ?? 0) + 1))
      indegree.set(target, (indegree.get(target) ?? 1) - 1)
      if (indegree.get(target) === 0) queue.push(target)
    }
  }

  const layers = new Map<number, TidyNode[]>()
  for (const node of connectedNodes) {
    const layerIndex = rank.get(componentByNode.get(node.id)!) ?? 0
    layers.set(layerIndex, [...(layers.get(layerIndex) ?? []), node])
  }
  const maxLayer = Math.max(...layers.keys())
  for (const layer of layers.values()) layer.sort(stablePositionCompare)
  for (let pass = 0; pass < 2; pass += 1) {
    let order = new Map<string, number>()
    for (let layerIndex = 0; layerIndex <= maxLayer; layerIndex += 1) {
      const layer = layers.get(layerIndex) ?? []
      reorderLayer(layer, incoming, order)
      layer.forEach((node, index) => order.set(node.id, index))
    }
    order = new Map<string, number>()
    for (let layerIndex = maxLayer; layerIndex >= 0; layerIndex -= 1) {
      const layer = layers.get(layerIndex) ?? []
      reorderLayer(layer, outgoing, order)
      layer.forEach((node, index) => order.set(node.id, index))
    }
  }

  const layerWidths: number[] = []
  for (let layerIndex = 0; layerIndex <= maxLayer; layerIndex += 1) {
    layerWidths[layerIndex] = Math.max(...(layers.get(layerIndex) ?? []).map((node) => footprint(node).width), 0)
  }
  const layerX: number[] = [ORIGIN_X]
  for (let layerIndex = 1; layerIndex <= maxLayer; layerIndex += 1) {
    layerX[layerIndex] = layerX[layerIndex - 1] + layerWidths[layerIndex - 1] + COLUMN_GAP
  }
  let connectedBottom = ORIGIN_Y
  for (let layerIndex = 0; layerIndex <= maxLayer; layerIndex += 1) {
    let y = ORIGIN_Y
    for (const node of layers.get(layerIndex) ?? []) {
      result.set(node.id, { x: Math.round(layerX[layerIndex]), y: Math.round(y) })
      y += footprint(node).height
    }
    connectedBottom = Math.max(connectedBottom, y)
  }
  if (orphanNodes.length > 0) {
    flowGrid(orphanNodes, connectedBottom + MAJOR_LANE_GAP, layoutWidthFor(orphanNodes, targetAspect), result)
  }
  return result
}

/** 当前分类节点 → 整理后坐标。返回 Map<id, position>，与入参节点等集。 */
export function tidyCanvasLayout(
  nodes: readonly TidyNode[],
  edges: readonly TidyEdge[],
  targetAspect: number,
  mode: TidyLayoutMode = 'flow',
): Map<string, Point> {
  return mode === 'type' ? tidyByType(nodes, targetAspect) : tidyByFlow(nodes, edges, targetAspect)
}
