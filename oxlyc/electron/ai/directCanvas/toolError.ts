import type { APICallError } from 'ai'
import { directToolErrors } from '../../shared/directCanvasErrors'

const guidance = {
  schema: '请核对所选接口是否兼容该模型的工具参数格式。',
  unsupported: '请使用支持工具调用的模型和接口。',
  history: '请先核对已完成的操作，再继续任务。',
  request: '接口没有明确说明原因，请核对模型与接口设置。',
}

/** Classify the failure in memory. Never echo vendor strings, request bodies,
 * credentials or URLs into an exception, activity or persisted conversation. */
export function directToolFailure(error: APICallError, priorToolCalls: boolean) {
  const status = error.statusCode
  if (![400, 404, 422, 501].includes(status ?? 0)) return
  const data = error.data as { error?: { code?: unknown; param?: unknown } } | undefined
  const fields = [error.message, data?.error?.code, data?.error?.param]
    .filter(value => typeof value === 'string').map(value => value.slice(0, 3000)).join(' ')
  if (!/\btools?\b|tool[_ -](?:calls?|choice|use|result|definition)|function[_ -]?(?:call|schema|parameters)|schema for function|工具调用|函数调用/iu.test(fields)) return
  const reason = /tool_call_id|function_call_output|call_id|tool (?:message|result)|messages? with role|must (?:be followed|follow)|reasoning_content|工具调用记录/iu.test(fields) ? 'history'
    : /schema|additionalProperties|\bparameters\b|function_parameters|\brequired\b.{0,25}properties|strict mode|参数格式|工具定义/iu.test(fields) ? 'schema'
    : /tool_choice|parallel_tool_calls|tools?(?:\.\w|\[)/iu.test(fields) ? 'request'
    : /(?:does not support|unsupported|not supported|not available|not implemented|不支持).{0,30}(?:tools?\b|function[_ -]?call|工具调用|函数调用)|(?:tools?\b|function[_ -]?calling|工具调用|函数调用).{0,30}(?:not supported|not available|unsupported|不支持)/iu.test(fields) ? 'unsupported'
    : 'request'
  const progress = priorToolCalls ? '本轮已有工具调用，请查看执行记录，避免重复提交。' : '模型尚未调用具体的画布工具。'
  return new Error(directToolErrors[reason] + '（HTTP ' + status + '）。' + progress + guidance[reason])
}
