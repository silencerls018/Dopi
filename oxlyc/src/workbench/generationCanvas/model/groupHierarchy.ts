import type { NodeGroup } from './generationCanvasTypes'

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
