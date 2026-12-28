import { directToolErrors, directToolFailureText, directToolQuestion, englishDirectToolErrors, type DirectToolIssue } from '../../../../electron/shared/directCanvasErrors'
import { chatText } from '../../../../electron/shared/canvasChatCopy'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

const reasons = {
  schema: '上次请求中的工具说明格式没有通过接口校验。请检查模型和接口的工具参数格式是否兼容。',
  unsupported: '上次使用的接口不支持工具调用。要操作项目，请选择支持工具调用的模型和接口。',
  history: '接口拒绝了带有工具调用记录的后续对话。请先核对已完成的步骤，再换用支持多轮工具调用的接口继续。',
  request: '上次接口拒绝了带工具的请求。仅凭这条错误无法确定是模型不支持，还是接口的参数格式不兼容。请先核对模型和接口的工具调用设置。',
} satisfies Record<DirectToolIssue, string>

const enReasons = {
  schema: 'The API rejected the tool definitions. Check the parameter format supported by this model and API.',
  unsupported: 'The previous API does not support tool calls. Choose a model and API that support them to work on the project.',
  history: 'The API rejected the follow-up containing tool history. Check completed actions, then switch to an API that supports multi-turn tool use.',
  request: 'The API rejected the request. This error alone cannot distinguish a model limitation from an incompatible API format. Check the tool settings for both.',
} satisfies Record<DirectToolIssue, string>

const legacyError = '当前 API 拒绝了工具调用，请换用支持工具调用的模型。'

function reasonFor(content: string): DirectToolIssue | undefined {
  // Errors are appended after any streamed text. Do not repeat model output,
  // provider diagnostics, tool arguments or paths in the local explanation.
  const error = content.trim().split(/\n\s*\n/u).at(-1)?.replace(/^Dopi[：:]\s*/u, '')
  if (error === legacyError) return 'request'
  for (const key of Object.keys(directToolErrors) as DirectToolIssue[]) {
    if (error?.startsWith(directToolErrors[key]) || error?.startsWith(englishDirectToolErrors[key])) return key
  }
}

/** Only translate a complete Dopi error suffix. Keep any preceding streamed reply intact. */
export function directToolFailureDisplay(content: string): string {
  const suffix = /(?:^|\n\n)Dopi[：:] ?([^\n]+)$/u.exec(content)
  if (!suffix) return content
  const error = suffix[1]
  const prefix = content.slice(0, content.length - suffix[0].trimStart().length) + chatText('Dopi：', 'Dopi: ')
  if (error === legacyError) return prefix + chatText(legacyError, 'The API rejected the tool request. Check the model and API settings.')
  const reason = reasonFor(error)
  const status = Number(/HTTP (\d{3})/u.exec(error)?.[1])
  if (!reason || !status) return content
  const locale = error.startsWith(directToolErrors[reason]) ? 'zh-CN' : 'en'
  for (const prior of [true, false]) {
    if (error === directToolFailureText(reason, status, prior, locale)) return prefix + directToolFailureText(reason, status, prior)
  }
  return content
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
    chatText('Dopi 向模型提供两个入口，一个用来查询有哪些画布操作，另一个用来执行选定的操作。',
      'Dopi offers two tools to the model. One lists canvas actions and the other runs a selected action. ') + chatText(reasons[reason], enReasons[reason]),
    boards && chatText('“场次画布已就绪”是 Dopi 在本地完成的准备步骤，不能证明后续任务已经完成。',
      '“Scene canvases ready” only confirms local preparation. It does not confirm the rest of the task.'),
    steps ? chatText('已有的操作请以执行记录为准。这次解释没有重试原任务。', 'Check the activity log for actions already taken. I did not retry the task.')
      : chatText('执行记录里没有具体工具的调用回执，无法确认是哪项操作被拒绝。这次解释没有重试原任务。',
        'The log has no receipt for a specific tool, so I can’t tell which action was rejected. I did not retry the task.'),
  ].filter(Boolean).join('\n\n')
}
