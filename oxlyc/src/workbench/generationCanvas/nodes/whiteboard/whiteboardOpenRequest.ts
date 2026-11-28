const pendingAutoOpenNodeIds = new Set<string>()

/** 连线菜单新建画板后的瞬态打开请求；不写入项目，避免重新打开项目时再次弹窗。 */
export function requestWhiteboardAutoOpen(nodeId: string): void {
  if (nodeId) pendingAutoOpenNodeIds.add(nodeId)
}

export function hasWhiteboardAutoOpen(nodeId: string): boolean {
  return pendingAutoOpenNodeIds.has(nodeId)
}

export function consumeWhiteboardAutoOpen(nodeId: string): boolean {
  if (!pendingAutoOpenNodeIds.has(nodeId)) return false
  pendingAutoOpenNodeIds.delete(nodeId)
  return true
}
