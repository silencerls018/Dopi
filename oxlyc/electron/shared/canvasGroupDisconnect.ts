type Group = {
  id: string
  nodeIds: readonly string[]
  inputLinks?: { sourceNodeId: string; mode?: string }[]
  outputLinks?: { targetNodeId: string }[]
  updatedAt: number
}
type Edge = { viaGroupId?: string; source: string; target: string; mode?: string }

type GroupEdgeDisconnectScope =
  | { groupId: string; direction: 'input'; sourceNodeId: string; mode?: string }
  | { groupId: string; direction: 'output'; targetNodeId: string }

/**
 * 展开边反查用户当初建的那条编组声明。断开命令必须以该声明为边界，
 * 否则 N 根重叠物化边只少一根，用户视觉上就是“没反应”。
 */
export function resolveGroupEdgeDisconnectScope(
  edge: Edge,
  groups: readonly Group[],
): GroupEdgeDisconnectScope | null {
  if (!edge.viaGroupId) return null
  const group = groups.find((candidate) => candidate.id === edge.viaGroupId)
  if (!group) return null
  const output = group.outputLinks?.find((link) => link.targetNodeId === edge.target)
  if (output && group.nodeIds.includes(edge.source)) {
    return { groupId: group.id, direction: 'output', targetNodeId: output.targetNodeId }
  }
  const input = group.inputLinks?.find((link) => (
    link.sourceNodeId === edge.source
      && (link.mode == null || link.mode === edge.mode)
      && group.nodeIds.includes(edge.target)
  ))
  return input
    ? { groupId: group.id, direction: 'input', sourceNodeId: input.sourceNodeId, ...(input.mode ? { mode: input.mode } : {}) }
    : null
}

export function isEdgeInDisconnectScope(edge: Edge, scope: GroupEdgeDisconnectScope): boolean {
  if (edge.viaGroupId !== scope.groupId) return false
  if (scope.direction === 'output') return edge.target === scope.targetNodeId
  return edge.source === scope.sourceNodeId && (scope.mode == null || edge.mode === scope.mode)
}

export function removeGroupLink(group: Group, groupScope: GroupEdgeDisconnectScope) {
  if (groupScope.direction === 'output') {
    const next = group.outputLinks?.filter((link) => link.targetNodeId !== groupScope.targetNodeId)
    if (next?.length) group.outputLinks = next
    else delete group.outputLinks
  } else {
    const next = group.inputLinks?.filter((link) => !(
      link.sourceNodeId === groupScope.sourceNodeId
        && (groupScope.mode == null || link.mode === groupScope.mode)
    ))
    if (next?.length) group.inputLinks = next
    else delete group.inputLinks
  }
  group.updatedAt = Date.now()
}
