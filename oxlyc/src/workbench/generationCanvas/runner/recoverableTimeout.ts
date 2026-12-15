import type { TaskKind } from '../../api/taskApi'

const timeoutLogPrefix = '生成超时(可找回): '

/** Older snapshots also store the diagnostic timeout message in node.error. */
export function recoverableProviderReason(message?: string): string | undefined {
  const reason = message?.trim()
  return reason && !reason.startsWith(timeoutLogPrefix) ? reason : undefined
}

/** 续查所需的最小上下文（全可由节点 derive，taskId 已落盘）。 */
export type RecoverableTimeoutDetail = {
  shotBlocking4kDelivery?: true
  taskId: string
  vendor: string
  taskKind: TaskKind
  modelKey: string
}

/**
 * 异步任务轮询超时但**上游可能仍在跑/已出片**的可找回错误。
 * 刻意独立于普通错误：runGenerationNode 据此把节点落 `recoverable` 而非 `error`（不进红色错误桶），
 * 用户可「重新拉取结果」找回。携带 detail 供续查（虽然 recover 动作目前从节点重建，这里也带上备用）。
 */
export class RecoverableTimeoutError extends Error {
  readonly recoverable = true as const
  readonly detail: RecoverableTimeoutDetail
  /**
   * 最后一次查询失败的真实原因（如「6home 会话已失效，请重新登录」）。
   * 有它就用它当 message——只说「生成超时」等于让用户对着一个已经能说清的原因干等。
   */
  readonly reason?: string
  constructor(detail: RecoverableTimeoutDetail, reason?: string) {
    super(reason || timeoutLogPrefix + detail.taskId)
    this.name = 'RecoverableTimeoutError'
    this.detail = detail
    this.reason = reason
  }
}

export function isRecoverableTimeoutError(error: unknown): error is RecoverableTimeoutError {
  return error instanceof RecoverableTimeoutError
}
