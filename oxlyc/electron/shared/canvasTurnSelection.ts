// Keep the send-time selection across paging. Reading the live UI instead can
// redirect a delayed batch after the user has switched nodes or canvases.
export const selectionTool = 'oxlyc_read_turn_selection'
export function largeSelection(ids: readonly string[] = []) {
  return ids.length > 32 || ids.reduce((sum, id) => sum + id.length, 0) > 1200
}
export function selectionGuide(count: number) {
  return '本轮共指定 ' + count + ' 个节点。需要完整范围时用 oxlyc_canvas_run 调用 ' + selectionTool +
    '，arguments 首次传 {}，按 nextOffset 传 offset 读完。对象摘要只是样本，不能当作全量。'
}
export function selectionPage(ids: readonly string[], args: Record<string, unknown>) {
  const offset = args.offset === undefined ? 0 : args.offset
  if (!largeSelection(ids) || Object.keys(args).some(k => k !== 'offset') || typeof offset !== 'number' ||
      !Number.isSafeInteger(offset) || offset < 0 || offset >= ids.length) throw new Error('请使用本轮选区返回的 nextOffset，首次传 0。')
  const selectedNodeIds: string[] = []
  let length = 0
  for (let i = offset; i < ids.length && selectedNodeIds.length < 100; i++) {
    const size = JSON.stringify(ids[i]).length + 1
    if (length + size > 4000) break
    selectedNodeIds.push(ids[i])
    length += size
  }
  const end = offset + selectedNodeIds.length
  return { selectedNodeIds, total: ids.length, nextOffset: end < ids.length ? end : null }
}

export function verifiedSelection(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 20_000 || input.some(id =>
    typeof id !== 'string' || !id.length || id.length > 200 || id.includes('\0')))
    throw new Error('选中的画布节点无效')
  return [...new Set<string>(input)]
}
