/** A checked canvas operation stopped before it could perform the requested change. */
export class CanvasOperationRejected extends Error {
  constructor(message: string, readonly reason: string, readonly reviewed?: {
    target: string
    effects: readonly string[]
    nodeIds?: readonly string[]
  }) {
    super(message)
  }
}

/** Only the authenticated turn supplies a replacement Skill ID. Keep it out of chat text. */
export class CanvasResourceRejected extends CanvasOperationRejected {
  constructor(message: string, reason: 'attachment_unavailable' | 'skill_not_selected' | 'skill_resource_unavailable',
    readonly selectedSkillId?: string) {
    super(message, reason)
  }
}

// Some canvas calls cross the renderer RPC, which carries the message rather than the Error instance.
const rejectedBeforeWrite: Readonly<Record<string, string>> = {
  '排版期间任务或节点尺寸发生了变化，已保留原位置，请重新整理。': 'revision_changed',
  '整理期间画布已有变化，已保留最新内容，请重新整理。': 'revision_changed',
  '本场站位已更新，请重新读取后再保存。': 'revision_changed',
  '剧本原文已更改，请重新读取这一场。': 'revision_changed',
  '提示词版本已变化，请重读完整正文后修改。': 'revision_changed',
  '视频提示词版本已变化，请重读后再同步。': 'revision_changed',
  '视频节点已锁定或有未完成任务，请稍后同步站位文字。': 'video_locked_or_pending',
  '视频节点已锁定或有未完成任务，无法写入站位图引用。': 'video_locked_or_pending',
  '视频节点已锁定或有未完成任务，无法修改站位连线。': 'video_locked_or_pending',
  '已在聊天中请用户选择首图模型。请结束本轮，收到回答后继续。': 'awaiting_user',
  '已在聊天中请用户选择垫图改图模型。请结束本轮，收到回答后继续。': 'awaiting_user',
}

export function readCanvasOperationRejection(error: unknown): CanvasOperationRejected | undefined {
  if (error instanceof CanvasOperationRejected) return error
  if (error instanceof Error && Object.prototype.hasOwnProperty.call(rejectedBeforeWrite, error.message))
    return new CanvasOperationRejected(error.message, rejectedBeforeWrite[error.message])
}
