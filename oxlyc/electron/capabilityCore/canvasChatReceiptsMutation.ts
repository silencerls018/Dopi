import {
  sanitizeCanvasChatMutation, sanitizeCanvasChatReferences, type CanvasChatActivity, type CanvasChatReference,
} from '../shared/canvasChat'
import { canvasLayoutReport } from '../shared/organizeCanvasTool'

type Row = Record<string, unknown>
type Receipt = Pick<CanvasChatActivity, 'status' | 'message' | 'references' | 'mutation'>
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const id = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 300 && !/\p{Cc}/u.test(value)
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every(id)
const uncertain: Receipt = { status: 'error', message: '未收到完整的修改回执，请先核对画布，避免重复操作。' }

/** A successful tool call may be a preview, an idempotent edit or a verified
 * write. Link only host-confirmed outputs, never uncommitted preview IDs. */
export function canvasMutationReceipt(scope: { projectId: string; canvasId: string }, method: 'canvas.edit' | 'canvas.deleteNodes',
  params: Row, result: Row): Receipt {
  if (params.dryRun === true)
    return result.status === 'preview' && result.performed === false
      ? { status: 'done', mutation: { state: 'preview' }, message: '已预览影响，未修改画布。' }
      : { status: 'error', message: '未收到有效预览，请核对画布状态。' }
  if (result.verification === 'mismatch' || result.verification === 'unavailable')
    return { status: 'error', message: '修改已提交，尚未核实当前结果。请先查看画布，避免重复操作。' }
  if (result.status === 'unchanged' && result.performed === false) {
    const layout = Array.isArray(params.operations) && params.operations[0]?.type === 'organize_by_category' &&
      Array.isArray(result.results) && canvasLayoutReport(result.results[0])
    return { status: 'done', mutation: { state: 'unchanged' }, message: layout || '内容已一致，未修改画布。' }
  }
  // Older clients provide operation results without revision fields.
  const guarded = params.dryRun !== undefined || params.ifRevision !== undefined ||
    result.status !== undefined || result.performed !== undefined || result.verification !== undefined
  if (guarded && (result.status !== 'applied' || result.performed !== true || result.verification !== 'matched')) return uncertain
  if (result.changed === false) return { status: 'done', mutation: { state: 'unchanged' }, message: '未产生修改' }
  const canvasId = result.targetCanvasId ?? params.targetCanvasId ?? scope.canvasId
  if (!id(canvasId)) return uncertain
  if (method === 'canvas.deleteNodes') {
    if (!ids(result.deleted)) return { status: 'error', message: '未核实删除结果，请核对目标场次。' }
    const deleted = new Set(result.deleted)
    if (params.nodeIds !== undefined && (!ids(params.nodeIds) || new Set(params.nodeIds).size !== deleted.size ||
        params.nodeIds.some(item => !deleted.has(item)))) return uncertain
    const mutation = sanitizeCanvasChatMutation('oxlyc_delete_nodes', { state: 'applied', canvasId, deleted: [...deleted] })
    return mutation ? { status: 'done', mutation, message: '已删除 ' + deleted.size + ' 个节点' } : uncertain
  }
  const { operations } = params, { results } = result
  // A legacy change flag can close the activity, but cannot identify which
  // operations or nodes changed. Never issue a typed write receipt for it.
  if (!guarded && !operations && !results && result.changed === true)
    return { status: 'done', message: '画布有变化，未核实具体操作，请先查看画布。' }
  if (!Array.isArray(operations) || !operations.length || !Array.isArray(results) || results.length !== operations.length) return uncertain
  if (operations.length === 1 && operations[0]?.type === 'organize_by_category') {
    const message = canvasLayoutReport(results[0])
    return message ? { status: 'done', message } : { status: 'error', message: '未收到排版结果，请核对当前画布。' }
  }
  const references: CanvasChatReference[] = []
  // Each operation returns its requested target, including those that already
  // matched. When an actual diff is available only attest changed targets.
  const nodes = object(result.impact) && object(result.impact.nodes) ? result.impact.nodes : undefined
  const updated = nodes && object(nodes.updated) ? nodes.updated : undefined
  const allUpdated = updated?.truncated === true && operations.every(op => op?.type === 'update') &&
    new Set(operations.map(op => op.nodeId)).size === updated.count
  const changes = object(result.impact) && !allUpdated ? new Set(updated && ids(updated.ids) ? updated.ids : []) : undefined
  const add = (kind: 'node' | 'group', item: string, label?: unknown) =>
    references.push({ projectId: scope.projectId, canvasId, kind, id: item, ...(typeof label === 'string' && label && { label }) })
  const edited: string[] = [], created: string[] = []
  let layout = false, disconnected = false
  for (const [index, op] of operations.entries()) {
    const item = results[index]
    if (!object(op) || !object(item)) return uncertain
    switch (op.type) {
      case 'update':
        if (!id(item.nodeId) || item.nodeId !== op.nodeId) return uncertain
        if (changes && !changes.has(item.nodeId)) break
        edited.push(item.nodeId)
        add('node', item.nodeId, op.title)
        break
      case 'duplicate': {
        const copies = object(item.copies) && Object.values(item.copies)
        if (!ids(copies)) return uncertain
        for (const copy of copies) {
          created.push(copy)
          add('node', copy)
        }
        break
      }
      case 'disconnect':
        if (!ids(item.deletedEdgeIds)) return uncertain
        disconnected = true
        break
      case 'layout':
        if (!ids(item.arrangedNodeIds)) return uncertain
        for (const nodeId of item.arrangedNodeIds) add('node', nodeId)
        layout = true
        break
      case 'group': case 'rename_group':
        if (!id(item.groupId)) return uncertain
        add('group', item.groupId, op.name)
        layout = true
        break
      case 'ungroup':
        if (!id(item.removedGroupId)) return uncertain
        layout = true
        break
      default: return uncertain
    }
  }
  const mutation = sanitizeCanvasChatMutation('oxlyc_edit_canvas', { state: 'applied', canvasId, edited, created, layout, disconnected })
  const clean = sanitizeCanvasChatReferences(references)
  return mutation ? { status: 'done', mutation, ...(clean.length && { references: clean }) } : uncertain
}
