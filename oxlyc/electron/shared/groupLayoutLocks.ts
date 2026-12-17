type Group = {
  id: string
  nodeIds: readonly string[]
  categoryId?: string
  parentGroupId?: unknown
  layoutLocked?: boolean
}

type LayoutLock = { id: string; nodeIds: Set<string>; groupIds: Set<string> }

/** The outermost locked group owns movement, including collapsed subgroups.
 * The same membership protects both renderer and headless tidy operations. */
export function indexGroupLayoutLocks(groups: readonly Group[], nodes: readonly { id: string; categoryId?: string }[]) {
  const byNode = new Map<string, LayoutLock>()
  const byGroup = new Map<string, LayoutLock>()
  if (!groups.some(g => g.layoutLocked)) return { byNode, byGroup }

  const categories = new Map(nodes.map(n => [n.id, n.categoryId || 'shots']))
  const parents = new Map(groups.map(g => [g.id, g]))
  const locks = new Map<string, LayoutLock>()
  for (const group of groups) {
    let owner: Group | undefined
    let cursor: Group | undefined = group
    const visited = new Set<string>()
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id)
      if (cursor.layoutLocked) owner = cursor
      cursor = typeof cursor.parentGroupId === 'string' ? parents.get(cursor.parentGroupId) : undefined
    }
    if (!owner) continue
    const lock = locks.get(owner.id) ?? { id: owner.id, nodeIds: new Set<string>(), groupIds: new Set<string>() }
    locks.set(owner.id, lock)
    lock.groupIds.add(group.id)
    for (const id of group.nodeIds) {
      if (categories.get(id) === (owner.categoryId || 'shots')) lock.nodeIds.add(id)
    }
  }
  for (const lock of locks.values()) {
    // A group with one remaining member has no visible frame or unlock control.
    if (lock.nodeIds.size < 2) continue
    for (const id of lock.nodeIds) byNode.set(id, lock)
    for (const id of lock.groupIds) byGroup.set(id, lock)
  }
  return { byNode, byGroup }
}
