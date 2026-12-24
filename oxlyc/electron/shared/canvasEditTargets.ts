type Row = Record<string, unknown>
type Graph = {
  nodes: readonly { id: string; groupId?: unknown }[]
  edges: readonly { id: string; source: string; target: string }[]
  groups?: readonly { id: string; name: string; nodeIds: readonly string[]; parentGroupId?: unknown }[]
}

// Only the dispatcher can attach the snapshot used for the pending write.
// A tool's own nodeIds must never authenticate its edgeIds or groupId.
const graphKey = Symbol('canvasEditGraph')
type Review = Row & { [graphKey]?: { before: Graph; after: Graph } }
export function withCanvasEditGraph(params: Row, before: Graph, after: Graph): Review {
  return { ...params, [graphKey]: { before, after } }
}

function groupMembers(graph: Graph, groupId: unknown): string[] {
  const groups = graph.groups ?? []
  const root = groups.find(g => g.id === groupId)
  if (!root) return ['']
  const children = new Map<string, typeof root[]>()
  for (const group of groups) {
    if (typeof group.parentGroupId !== 'string') continue
    const list = children.get(group.parentGroupId) ?? []
    list.push(group)
    children.set(group.parentGroupId, list)
  }
  const pending = [root], visited = new Set<string>(), listed = new Set<string>()
  while (pending.length) {
    const group = pending.pop()!
    if (visited.has(group.id)) continue
    visited.add(group.id)
    for (const id of group.nodeIds) listed.add(id)
    for (const child of children.get(group.id) ?? []) pending.push(child)
  }
  // Old documents may retain membership on only one side of the relation,
  // or list deleted IDs which are no longer actual destinations.
  const members = new Set<string>()
  for (const node of graph.nodes) {
    if (listed.has(node.id) || (typeof node.groupId === 'string' && visited.has(node.groupId))) members.add(node.id)
  }
  return members.size ? [...members] : ['']
}

const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []

/** Direct targets are known at preflight. Indirect ones are checked again on
 * the actual baseline before the atomic commit, including in a mixed batch. */
export function canvasEditTargets(params: Review, operations: Row[]): string[] {
  const change = params[graphKey]
  const graph = change?.before
  const affected = operations.flatMap(op => {
    if (op.type === 'disconnect') return []
    if (op.type === 'rename_group' || op.type === 'ungroup') return graph ? groupMembers(graph, op.groupId) : []
    if (op.type === 'organize_by_category') return ['']
    const targets = op.type === 'update' ? ids([op.nodeId]) : ids(op.nodeIds)
    if (graph && op.type === 'group' && op.groupId && op.name !== undefined &&
        graph.groups?.find(group => group.id === op.groupId)?.name !== op.name)
      return [...targets, ...groupMembers(graph, op.groupId)]
    return targets.length ? targets : ['']
  })
  // One visible group wire can remove several underlying edges. Resolve the
  // actual delta after applying the entire batch, regardless of operation order.
  if (change && operations.some(op => op.type === 'disconnect')) {
    const remaining = new Set(change.after.edges.map(edge => edge.id))
    for (const edge of change.before.edges) if (!remaining.has(edge.id)) affected.push(edge.source, edge.target)
  }
  return affected
}

export function pendingCanvasEditTargets(params: Review): boolean {
  return !params[graphKey] && Array.isArray(params.operations) && params.operations.length > 0 &&
    params.operations.every(op => op?.type === 'disconnect' || op?.type === 'rename_group' || op?.type === 'ungroup')
}
