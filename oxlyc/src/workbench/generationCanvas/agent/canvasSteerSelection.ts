import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isScriptDocumentNode } from '../model/scriptDocument'

// Only the live turn owns this snapshot. Never persist a second copy of the node
// in the queue, or infer the original target from the current editor selection.
export type CanvasTurnSelection = { ids: ReadonlySet<string>; single?: GenerationCanvasNode }

export function canvasTurnSelection(nodes: readonly GenerationCanvasNode[], selected: readonly string[],
  pin: GenerationCanvasNode | undefined, attachments: CanvasQueuedMessage['attachments']): CanvasTurnSelection {
  const ids = new Set(selected)
  // A pinned script is sent as the original file, without its empty text shell.
  const sentScript = pin && isScriptDocumentNode(pin) && attachments?.some(file =>
    file.source?.nodeId === pin.id && file.url === pin.meta?.scriptUrl)
  if (sentScript) ids.add(pin.id)
  const node = ids.size === 1 ? nodes.find(item => ids.has(item.id)) : undefined
  return { ids, single: isScriptDocumentNode(node) && !sentScript ? undefined : node }
}

// The canvas store replaces edited nodes immutably. Moving or resizing a card
// alone does not invalidate its input. Avoid serializing rich text on every delta.
function sameSteerNode(original: GenerationCanvasNode, current?: GenerationCanvasNode) {
  return original === current || !!current && original.id === current.id && original.kind === current.kind &&
    original.title === current.title && original.prompt === current.prompt && original.contentJson === current.contentJson &&
    original.result === current.result && original.meta === current.meta && original.references === current.references &&
    original.locked === current.locked
}

/** turn/steer carries only text. It cannot send a new node, attachment or shortcut instruction. */
export function queuedInputError(row: CanvasQueuedMessage, selection?: CanvasTurnSelection, current?: GenerationCanvasNode) {
  if (row.attachmentAction) return '快捷操作会在本轮结束后完整发送'
  if (row.attachments?.length || row.nativeSkill) return '这条消息含附件或 Skill，等本轮结束后完整发送'
  if (!selection) return row.pinnedNodeId ? '这条消息引用了画布节点，等本轮结束后完整发送' : undefined
  const ids = row.selectedNodeIds ?? []
  if (!row.pinnedNodeId && !ids.length) return
  if ((row.pinnedNodeId && row.pinnedNodeId !== selection.single?.id) ||
    (ids.length && (ids.length !== selection.ids.size || ids.some(id => !selection.ids.has(id)))))
    return '这条消息引用了不同的节点，等本轮结束后完整发送'
  if (selection.ids.size === 1 && (!selection.single || !sameSteerNode(selection.single, current)))
    return '引用的节点已修改或移除，等本轮结束后重新核对'
}
