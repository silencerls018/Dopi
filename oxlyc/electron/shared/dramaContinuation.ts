import { isDramaTaskId } from './dramaAnalysisTool'

export const isDramaContinuationReply = (text: string) =>
  /^(?:请\s*)?(?:继续(?:吧|一下|处理|分析|拆解|拆资产|提交)?|接着(?:做|拆|分析|提交)?|go on|continue)[！!。.\s]*$/iu.test(text.trim())

export const dramaContinuationReceiptPrefix = '本聊天上一轮全剧资产分析的未完成任务回执：'

/** Only the typed receipt emitted by the chat history can cross IPC outside asset feedback. */
export function dramaContinuationReceiptIds(message: unknown, reference: unknown): string[] {
  if (typeof message !== 'string' || !isDramaContinuationReply(message) || typeof reference !== 'string'
    || reference.length > 256_000 || !reference.startsWith(dramaContinuationReceiptPrefix)) return []
  try {
    const ids: unknown = JSON.parse(reference.slice(dramaContinuationReceiptPrefix.length))
    return Array.isArray(ids) && ids.every(isDramaTaskId) ? [...new Set(ids)] : []
  } catch { return [] }
}

export function workBuddyDramaContinuationTarget(message: string, reference?: string): string | undefined {
  // Match the library's prefilled request, including when appended to an existing draft.
  const headings = [...message.matchAll(/(?:^|\n)继续《[^\r\n]+》的全剧资产分析(?:，范围为「[^\r\n]+」)?（taskId：([a-f0-9]{64})）。(?=\r?\n|$)/gu)]
  const ids = headings.length ? [...new Set(headings.map(match => match[1]))] : dramaContinuationReceiptIds(message, reference)
  return ids.length === 1 ? ids[0] : undefined
}
