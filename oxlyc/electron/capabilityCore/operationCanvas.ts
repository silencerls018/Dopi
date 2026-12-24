import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { CANVAS_INTENT_METHOD } from '../shared/canvasRequestIntent'

export function operationCanvasInstruction(id: string) {
  return '本轮用户明确指定之前的画布。仅操作该画布，忽略当前画布的选区。' +
    '读取节点、修改提示词或删除节点时传 ' + JSON.stringify({ targetCanvasId: id }) +
    '。列出节点时用 oxlyc_scene_canvas 的 list，scene 传相同 ID。先核对目标和节点，再按要求操作。' +
    '如需其他操作，请直接说明需要先切换到目标画布，不得改用当前画布。'
}

const allowed = new Set([CANVAS_INTENT_METHOD, 'canvas.ask', 'canvas.attachment', 'canvas.skill', 'models.list'])
const mismatch = '目标画布不符，已拦下。请切到目标画布重试。'

/** Keep the authenticated origin intact. Only existing ID-addressable tools
 * can act on another canvas. Never let a missing destination default to origin. */
export function bindOperationCanvas(id: string, method: string, params: Record<string, unknown>) {
  if (allowed.has(method)) return
  if (method === 'canvas.read' || method === 'canvas.setPrompt' || method === 'canvas.deleteNodes') {
    if (params.targetCanvasId !== undefined && params.targetCanvasId !== id)
      throw new CanvasOperationRejected(mismatch, 'target_out_of_scope')
    params.targetCanvasId = id
    return
  }
  if (method === 'canvas.scene') {
    const request = params.request as { action?: unknown; scene?: unknown } | undefined
    if (request?.action === 'list') {
      if (request.scene !== undefined && request.scene !== id)
        throw new CanvasOperationRejected(mismatch, 'target_out_of_scope')
      params.request = { ...request, scene: id }
      return
    }
  }
  throw new CanvasOperationRejected('这项操作不支持跨画布，请切回上一张再试。', 'target_out_of_scope')
}
