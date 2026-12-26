import { directToolErrors, directToolQuestion } from '../../../../electron/shared/directCanvasErrors'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

const reasons = {
  schema: '上次请求中的工具说明格式没有通过接口校验。请检查模型和接口的工具参数格式是否兼容。',
  unsupported: '上次使用的接口不支持工具调用。要操作项目，请选择支持工具调用的模型和接口。',
  history: '接口拒绝了带有工具调用记录的后续对话。请先核对已完成的步骤，再换用支持多轮工具调用的接口继续。',
  request: '上次接口拒绝了带工具的请求。仅凭这条错误无法确定是模型不支持，还是接口的参数格式不兼容。请先核对模型和接口的工具调用设置。',
} satisfies Record<keyof typeof directToolErrors, string>

function reasonFor(content: string) {
  // Errors are appended after any streamed text. Do not repeat model output,
  // provider diagnostics, tool arguments or paths in the local explanation.
  const error = content.trim().split(/\n\s*\n/u).at(-1)?.replace(/^Dopi[：:]\s*/u, '')
  if (error === '当前 API 拒绝了工具调用，请换用支持工具调用的模型。') return reasons.request
  for (const key of Object.keys(directToolErrors) as Array<keyof typeof directToolErrors>) {
    if (error?.startsWith(directToolErrors[key])) return reasons[key]
  }
}

/** Only the immediately preceding error in this conversation can explain a
 * short follow-up. Failed replies are deliberately excluded from API history. */
export function directToolFailureReply(text: string, history: readonly WorkbenchAiMessage[], canvasId: string, vendorKey?: string) {
  const user = history.at(-2), reply = history.at(-1)
  if (!vendorKey || user?.role !== 'user' || user.canvasRequest?.canvasId !== canvasId ||
      user.canvasRequest.directVendorKey !== vendorKey || user.canvasRequest.operationCanvasId ||
      reply?.role !== 'assistant' || reply.status !== 'error' || !directToolQuestion(text, true)) return
  const reason = reasonFor(reply.content)
  if (!reason) return
  const boards = reply.canvasActivity?.some(a => a.toolName === 'canvas.scriptBoards' && a.kind === 'notice' && a.status === 'done')
  const steps = reply.canvasActivity?.some(a => !a.kind && a.toolName.startsWith('oxlyc_'))
  return [
    'Dopi 向模型提供两个入口，一个用来查询有哪些画布操作，另一个用来执行选定的操作。' + reason,
    boards && '“场次画布已就绪”是 Dopi 在本地完成的准备步骤，不能证明后续任务已经完成。',
    steps ? '已有的操作请以执行记录为准。这次解释没有重试原任务。'
      : '执行记录里没有具体工具的调用回执，无法确认是哪项操作被拒绝。这次解释没有重试原任务。',
  ].filter(Boolean).join('\n\n')
}
