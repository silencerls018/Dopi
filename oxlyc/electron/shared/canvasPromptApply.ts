import { CanvasOperationRejected } from './canvasOperationRejected'

type ReferenceIssue = 'missing' | 'ambiguous' | 'stale'

/** Raised only while resolving a proposed prompt, before any store update. */
export class VideoAssetReferenceError extends Error {
  constructor(message: string, readonly issue: ReferenceIssue, readonly tag: string) {
    super(message)
  }
}

// Keep arbitrary node text, paths and exception messages off the receipt.
const safeTag = (tag: unknown) => typeof tag === 'string' && /^[\p{L}\p{N}·_ -]{1,64}$/u.test(tag) ? tag : ''
export function promptNotApplied(nodeId: string, issue: ReferenceIssue | 'changed', tag?: string) {
  return { ok: false, performed: false, phase: 'prompt_validation', nodeId, issue, tag: safeTag(tag) } as const
}

/** Only the prompt-specific renderer channel can report a rejected edit.
 * Missing acknowledgements or replies for another node remain indeterminate. */
export function checkPromptApplyReply(value: unknown, nodeId: string) {
  const reply = value as Record<string, unknown> | undefined
  if (reply?.ok === true && reply.performed !== false && !reply.issue) return
  if (reply?.ok === false && reply.phase === 'prompt_validation' && reply.performed === false && reply.nodeId === nodeId) {
    const tag = safeTag(reply.tag)
    const name = tag ? '「@' + tag + '」' : ''
    switch (reply.issue) {
      case 'missing':
        throw new CanvasOperationRejected('提示词未写入。找不到引用的素材' + name + '，原文已保留。', 'prompt_reference_missing')
      case 'ambiguous':
        throw new CanvasOperationRejected('提示词未写入。有多份素材匹配' + name + '，需要核对具体版本。', 'prompt_reference_ambiguous')
      case 'stale':
        throw new CanvasOperationRejected('提示词未写入。引用的素材' + name + '已变化或不属于当前项目，请核对原图。', 'prompt_reference_stale')
      case 'changed':
        throw new CanvasOperationRejected('画布已变化，本次没有写入提示词。请重读当前节点后再修改。', 'revision_changed')
    }
  }
  throw new Error('无法确认本次提示词是否写入。')
}
