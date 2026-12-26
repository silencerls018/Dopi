import { canvasTitleQuery } from '../shared/findCanvasNodesTool'
import type { CanvasNode, CanvasSnapshot } from './canvasGraph'

export function matchingCanvasTitles(nodes: CanvasNode[], query: string) {
  const needle = query.toLowerCase()
  const exact: CanvasNode[] = [], partial: CanvasNode[] = []
  for (const node of nodes) {
    if (typeof node.title !== 'string') continue
    const title = node.title.toLowerCase()
    if (title === needle) exact.push(node)
    else if (title.includes(needle)) partial.push(node)
  }
  return { matches: exact.concat(partial), exactCount: exact.length }
}

export function findCanvasNodes(snapshot: CanvasSnapshot, search: unknown) {
  const { query, offset, limit } = canvasTitleQuery.parse(search)
  const { matches, exactCount } = matchingCanvasTitles(snapshot.nodes, query)
  if (offset > matches.length) throw new Error('查找结果已超过末页，请从 offset=0 重新查询')
  const nodes = matches.slice(offset, offset + limit).map(node => ({
    id: node.id, title: node.title.slice(0, 200).replace(/[\uD800-\uDBFF]$/u, ''), ...(node.title.length > 200 && { titleTruncated: true }),
    kind: node.kind, categoryId: node.categoryId || 'shots', ...(typeof node.groupId === 'string' && node.groupId && { groupId: node.groupId }),
    position: { x: node.position?.x ?? 0, y: node.position?.y ?? 0 }, locked: node.locked === true,
  }))
  return { total: matches.length, exactCount, nodes,
    nextOffset: offset + nodes.length < matches.length ? offset + nodes.length : null }
}
