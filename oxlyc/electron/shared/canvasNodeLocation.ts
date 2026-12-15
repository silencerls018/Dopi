/** Node IDs can survive copying a scene. Require the owner when IDs occur in more than one canvas. */
export function uniqueNodeCanvas(nodeId: string, canvases: readonly { id: string; name?: string; nodes: readonly { id: string }[] }[]): string {
  const matches = canvases.filter(canvas => canvas.nodes.some(node => node.id === nodeId))
  if (!matches.length) throw new Error(`本项目找不到节点「${nodeId}」，请核对节点 ID 和场次。`)
  if (matches.length > 1) throw new Error(`节点 ID「${nodeId}」属于多个画布，请指定 targetCanvasId：${matches.map(canvas => canvas.name ? canvas.name + ' (' + canvas.id + ')' : canvas.id).join('、')}`)
  return matches[0].id
}
