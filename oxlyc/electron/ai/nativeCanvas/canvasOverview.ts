import type { CanvasMcpResult } from './mcpClient'

// A broad initial read is often just for orientation. Keep each cursor
// independent. A caller that explicitly pages a list still gets the host's
// large batch size for that list, including when it starts at offset 0.
const initialLists = [
  ['nodes', 'totalNodes', 'offset', 'nextOffset', 24],
  ['edges', 'totalEdges', 'edgeOffset', 'nextEdgeOffset', 48],
  ['groups', 'totalGroups', 'groupOffset', 'nextGroupOffset', 16],
] as const

export function initialCanvasOverview(result: CanvasMcpResult, args: Record<string, unknown>): CanvasMcpResult {
  if (args.nodeId !== undefined || result.isError || result.content?.length !== 1) return result
  const block = result.content[0]
  if (block?.type !== 'text' || !block.text || block.text.length < 8000) return result
  let page: Record<string, unknown>
  try { page = JSON.parse(block.text) } catch { return result }
  if (!page || typeof page !== 'object' || 'nodeId' in page || 'prompt' in page) return result
  let changed = false
  for (const [key, total, offset, next, count] of initialLists) {
    const rows = page[key]
    if (args[offset] !== undefined || !Array.isArray(rows) || rows.length <= count || !(next in page)
      || typeof page[total] !== 'number' || page[total] < rows.length) continue
    page[key] = rows.slice(0, count)
    page[next] = count
    changed = true
  }
  return changed ? {
    ...result,
    content: [{ ...block, text: JSON.stringify(page) }],
    ...(result.structuredContent && { structuredContent: page }),
  } : result
}
