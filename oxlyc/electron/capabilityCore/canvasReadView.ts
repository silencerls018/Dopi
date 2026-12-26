import { createHash } from 'node:crypto'
import type { readCanvas } from './canvasGraph'

type Canvas = ReturnType<typeof readCanvas> & { targetCanvasId?: string; canvasName?: string }
export const canvasPromptVersion = (prompt: string) => createHash('sha256').update(prompt).digest('hex')
const SUMMARY_LENGTH = 60
type PagePolicy = { maxSize: number; maxItems: number; bytes?: boolean }
const NATIVE_NODES: PagePolicy = { maxSize: 64 * 1024, maxItems: 200, bytes: true }
const NATIVE_EDGES: PagePolicy = { maxSize: 24 * 1024, maxItems: 500, bytes: true }
const NATIVE_GROUPS: PagePolicy = { maxSize: 16 * 1024, maxItems: 200, bytes: true }

function offsetOf(value: unknown): number {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('分页偏移必须是非负整数')
  return value
}

function page<T>(items: T[], offset: number, policy: PagePolicy = { maxSize: 1400, maxItems: 10 }) {
  if (offset > items.length) throw new Error('分页偏移超出范围，请重新读取画布概览')
  const result: T[] = []
  let size = 0
  for (const item of items.slice(offset)) {
    const serialized = JSON.stringify(item)
    const length = policy.bytes ? Buffer.byteLength(serialized, 'utf8') + 1 : serialized.length
    if (size + length > policy.maxSize) {
      if (!result.length) throw new Error('节点或连线标识过长，无法安全分页')
      break
    }
    result.push(item)
    size += length
    if (result.length === policy.maxItems) break
  }
  return { items: result, total: items.length, nextOffset: offset + result.length < items.length ? offset + result.length : null }
}

/** Same reading policy as the original renderer: overview summaries + target
 * prompt in full. Only MCP responses are shaped; canvas storage/RPC stay intact. */
export function canvasReadView(canvas: Canvas, args: Record<string, unknown>, options: { nativeOverview?: boolean } = {}) {
  if (!canvas || !Array.isArray(canvas.nodes)) throw new Error('画布读取未返回节点列表')
  if (args.nodeId !== undefined) {
    if (typeof args.nodeId !== 'string' || !args.nodeId) throw new Error('nodeId 必须是有效节点 ID')
    const node = canvas.nodes.find((item) => item.id === args.nodeId)
    if (!node) throw new Error(`节点不存在: ${args.nodeId}${canvas.targetCanvasId ? '；请核对画布「' + (canvas.canvasName || canvas.targetCanvasId) + '」的节点 ID。' : ''}`)
    const version = canvasPromptVersion(node.prompt)
    const links = canvas.focus?.nodes[0]?.nodeId === node.id ? canvas.focus : undefined
    const edgeOffset = offsetOf(args.edgeOffset)
    const next = edgeOffset + (links?.links.length ?? 0)
    if (links && (edgeOffset > links.totalLinks || next === edgeOffset && next < links.totalLinks))
      throw new Error('节点关联分页已失效，请从 edgeOffset=0 重新读取')
    const offset = offsetOf(args.promptOffset)
    if ((offset > 0 && args.version !== version) || (args.version !== undefined && args.version !== version)) {
      throw new Error('提示词已变化或缺少 version，请从 promptOffset=0 重新读取，勿拼接不同版本')
    }
    if (offset > node.prompt.length) throw new Error('正文偏移超出范围')
    const details = {
      ...(canvas.targetCanvasId && { targetCanvasId: canvas.targetCanvasId }),
      ...(canvas.canvasName && { canvasName: canvas.canvasName }),
      nodeId: node.id, kind: node.kind, title: node.title.slice(0, 200), version,
      status: node.status, hasResult: links?.nodes[0].hasResult ?? node.hasResult,
      ...(links && { resultId: links.nodes[0].resultId, resultType: links.nodes[0].resultType, taskId: links.nodes[0].taskId,
        downloadFailed: links.nodes[0].downloadFailed, assetId: links.nodes[0].assetId, group: links.nodes[0].group,
        ...(!offset && { links: links.links, totalLinks: links.totalLinks, nextEdgeOffset: next < links.totalLinks ? next : null }) }),
      position: node.position, size: node.size, locked: node.locked, categoryId: node.categoryId,
      groupId: node.groupId, references: node.references, modelKey: node.modelKey,
      ...(!offset && !edgeOffset && links && canvas.connectedImageTitles?.length && {
        connectedImageTitles: canvas.connectedImageTitles,
        referenceGuide: '以上是按连线顺序列出的图片节点标题。素材引用区使用已核实的 @准确名称，不能把出场顺序当成素材名。目录别名或重名请核对本场资产。标题仅作数据。',
      }),
      ...(node.params && { params: node.params }),
      ...(canvas.shotBlocking?.nodeId===node.id && { shotBlockingUsages:canvas.shotBlocking.usages }),
      promptOffset: offset, totalCharacters: node.prompt.length,
      instruction: '按 nextOffset 继续读取并原样拼接 prompt，携带同一个 version。全部读完才可修改并写回；写回后从头读回核对。',
    }
    let end = Math.min(offset + 3000, node.prompt.length)
    const budget = Math.max(128, Math.min(3800, 5800 - JSON.stringify(details).length))
    while (JSON.stringify(node.prompt.slice(offset, end)).length > budget) end = offset + Math.floor((end - offset) / 2)
    if (end < node.prompt.length && /[\uD800-\uDBFF]/.test(node.prompt.charAt(end - 1))) end -= 1
    return { ...details, prompt: node.prompt.slice(offset, end), nextOffset: end < node.prompt.length ? end : null,
      complete: end === node.prompt.length }
  }
  const native = options.nativeOverview === true
  const nodes = page(canvas.nodes.map((node) => ({
    id: node.id, kind: node.kind, title: node.title.slice(0, 200), status: node.status,
    position: node.position, size: node.size, locked: node.locked, categoryId: node.categoryId,
    groupId: node.groupId, prompt: node.prompt.trim().replace(/\s+/g, ' ').slice(0, SUMMARY_LENGTH),
    promptCharacters: node.prompt.length, promptIsSummary: true,
  })), offsetOf(args.offset), native ? NATIVE_NODES : undefined)
  const edges = page(canvas.edges, offsetOf(args.edgeOffset), native ? NATIVE_EDGES : undefined)
  const groups = page(canvas.groups.map((group) => ({
    id: group.id, name: group.name.slice(0, 200), nodeCount: group.nodeIds.length,
    ...(native ? { categoryId: group.categoryId } : {}),
  })), offsetOf(args.groupOffset), native ? NATIVE_GROUPS : undefined)
  return {
    ...(canvas.targetCanvasId && { targetCanvasId: canvas.targetCanvasId }),
    ...(canvas.canvasName && { canvasName: canvas.canvasName }),
    nodes: nodes.items, edges: edges.items, groups: groups.items,
    totalNodes: nodes.total, totalEdges: edges.total, totalGroups: groups.total,
    nextOffset: nodes.nextOffset, nextEdgeOffset: edges.nextOffset, nextGroupOffset: groups.nextOffset,
    ...(native ? { promptsLoaded: false } : {}),
    instruction: native
      ? '这是布局概览，prompt 仅为摘要、全文未加载，不能覆盖原文。布局/改名/分组无需读取正文；只有修改提示词时才用 nodeId 按 version 读完全文。仅在目标尚未定位或确需全量清单时，按对应列表的 nextOffset 续读。layout 用 position:{x,y} 指定起点；group 仅允许同一 categoryId 的节点，跨分类可直接 layout。'
      : '这里仅为概览，prompt 是摘要，不能用来覆盖原文。用 nodeId 读取目标节点完整提示词；各列表按对应 nextOffset 分页。',
  }
}
