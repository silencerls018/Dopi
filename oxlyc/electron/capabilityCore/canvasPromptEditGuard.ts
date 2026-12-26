import type { CanvasPromptEdit } from '../shared/canvasPromptEdit'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { canvasActionEffects } from '../shared/canvasRequestIntent'
import type { CanvasSnapshot } from './canvasGraph'
import { checkPromptTiming } from './canvasPromptTiming'

/** Tighten an existing authorized edit to the node the user actually chose. */
export class CanvasPromptEditGuard {
  private original?: string

  constructor(private readonly edit: CanvasPromptEdit) {}

  assertAction(method: string, params: Record<string, unknown>) {
    if (!canvasActionEffects(method, params).length) return
    const { nodeId } = this.edit
    if (method === 'canvas.setPrompt' && params.nodeId === nodeId) return
    if (method === 'canvas.edit' && Array.isArray(params.operations) && params.operations.every(op =>
      op?.type === 'update' && op.nodeId === nodeId && typeof op.prompt === 'string' &&
      Object.keys(op).every(key => ['type', 'nodeId', 'prompt', 'title'].includes(key)))) return
    throw new CanvasOperationRejected('仅可更新用户指定节点「' + nodeId + '」的提示词。请核对原文后用 oxlyc_set_node_prompt 提交。', 'target_out_of_scope')
  }

  assertWrite(before: CanvasSnapshot, after: CanvasSnapshot, steer?: string, preview = false) {
    const { nodeId, request } = this.edit
    const source = before.nodes.find(n => n.id === nodeId)
    const target = after.nodes.find(n => n.id === nodeId)
    if (!source || !target) throw new CanvasOperationRejected('原节点已移除，请重新指定改词目标。', 'target_out_of_scope')
    if (source.title !== target.title)
      throw new CanvasOperationRejected('本轮仅修改提示词，请保留原节点名称。', 'target_out_of_scope')
    if (source.kind !== 'video') return
    const original = this.original ?? source.prompt ?? ''
    if (!preview) this.original = original
    checkPromptTiming(steer ? request + '\n' + steer : request, original, target.prompt ?? '')
  }
}
