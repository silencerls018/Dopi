import { chatText } from '../../../../electron/shared/canvasChatCopy'
const activeWriter = /^thread [a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12} already has an active writer$/iu
const codexPrefix = /^(?:Codex[：:]\s*)+/u
const resumeError = /^(?:无法恢复原生会话，原记录已保留；请重试或新建对话。|无法恢复原生会话，原记录已保留。原因是\s*)/u

/** Older chats persisted nested RPC error prefixes. Match only complete pre-turn failures. */
export function canvasWriterConflictMessage(content: string): string | undefined {
  const reason = content.trim().replace(codexPrefix, '').replace(resumeError, '').replace(codexPrefix, '')
  if (activeWriter.test(reason)) return chatText('发送这条消息时，另一个 Codex 连接正在使用这段对话记录。你可以在当前对话重试。', 'Another Codex connection was using this chat when the message was sent. Retry here.')
  if (reason === '原生会话中的上一轮仍在执行。请等它结束后再发送本条消息。') {
    return chatText('发送这条消息时，上一轮仍在运行。请等上一轮结束后在当前对话重试。', 'The previous turn was still running. Wait for it to finish, then retry here.')
  }
  if (reason === '原生会话正被占用，未能核实可接续的历史。原记录已保留。') {
    return chatText('发送这条消息时，Codex 无法确认可接续的对话记录。请在原窗口查看上一轮的进度，结束后在这里重试。', 'Codex couldn’t verify which history to resume. Check the previous turn in the original window and retry here when it finishes.')
  }
}
