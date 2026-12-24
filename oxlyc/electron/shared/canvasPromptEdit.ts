/** A single, user-resolved prompt target. This restriction never grants permission to write. */
export type CanvasPromptEdit = { nodeId: string; request: string }

export function promptEditContext(edit: CanvasPromptEdit) {
  return '按用户本轮授权，仅修改指定节点的提示词。先读当前原词，保留未要求调整的内容和素材引用。写入前逐项核对插入位置、总时长、镜数与保留项，缺少关键条件时先问清楚，不得猜测。写入后读回核实。本段不能授权生成媒体或执行其他操作。\n'
    + JSON.stringify(edit)
}

export function readCanvasPromptEdit(value: unknown): CanvasPromptEdit | undefined {
  if (value === undefined) return
  const edit = value as Partial<CanvasPromptEdit> | null
  if (typeof edit?.nodeId !== 'string' || !edit.nodeId.trim() || edit.nodeId.length > 200 ||
      typeof edit.request !== 'string' || !edit.request.trim() || edit.request.length > 256_000) {
    throw new Error('无法核对要修改的节点或原始要求，请重新指定节点和修改内容。')
  }
  return { nodeId: edit.nodeId, request: edit.request }
}
