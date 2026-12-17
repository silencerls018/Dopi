import { indexGroupLayoutLocks } from '../../../../electron/shared/groupLayoutLocks'
import type { GenerationCanvasNode, NodeGroup } from './generationCanvasTypes'

type LayoutState = { groups: readonly NodeGroup[]; nodes: readonly GenerationCanvasNode[] }
const cachedLocks = new WeakMap<LayoutState['nodes'], {
  groups: LayoutState['groups']
  index: ReturnType<typeof indexGroupLayoutLocks>
}>()

/** Store snapshots are immutable. All selected nodes share one membership lookup. */
export function groupLayoutLocks({ groups, nodes }: LayoutState) {
  const cached = cachedLocks.get(nodes)
  if (cached?.groups === groups) return cached.index
  const index = indexGroupLayoutLocks(groups, nodes)
  cachedLocks.set(nodes, { groups, index })
  return index
}

/** Expand only the move, never the user's edit, delete or generation selection. */
export function groupMoveTargets(state: LayoutState, ids: readonly string[]) {
  const nodeIds = new Set(ids)
  const groupIds = new Set<string>()
  const { byNode } = groupLayoutLocks(state)
  for (const id of ids) {
    const lock = byNode.get(id)
    if (!lock || groupIds.has(lock.id)) continue
    lock.nodeIds.forEach(nodeId => nodeIds.add(nodeId))
    lock.groupIds.forEach(groupId => groupIds.add(groupId))
  }
  return { nodeIds, groupIds }
}

/** 返回组自身及所有后代组直接成员的去重节点 id；循环引用会被安全截断。 */
export function getGroupDescendantNodeIds(groupId: string, groups: readonly NodeGroup[]): string[] {
  const children = new Map<string, NodeGroup[]>()
  for (const group of groups) {
    if (!group.parentGroupId) continue
    children.set(group.parentGroupId, [...(children.get(group.parentGroupId) || []), group])
  }
  const visited = new Set<string>()
  const nodeIds = new Set<string>()
  const visit = (id: string) => {
    if (visited.has(id)) return
    visited.add(id)
    const group = groups.find((candidate) => candidate.id === id)
    group?.nodeIds.forEach((nodeId) => nodeIds.add(nodeId))
    ;(children.get(id) || []).forEach((child) => visit(child.id))
  }
  visit(groupId)
  return [...nodeIds]
}

export function getGroupDepth(group: NodeGroup, groups: readonly NodeGroup[]): number {
  let depth = 0
  let parentId = group.parentGroupId
  const visited = new Set([group.id])
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId)
    const parent = groups.find((candidate) => candidate.id === parentId)
    if (!parent) break
    depth += 1
    parentId = parent.parentGroupId
  }
  return depth
}
