import type { APICallError } from 'ai'
import { directToolFailureText } from '../../shared/directCanvasErrors'

/** Classify the failure in memory. Never echo vendor strings, request bodies,
 * credentials or URLs into an exception, activity or persisted conversation. */
export function directToolFailure(error: APICallError, priorToolCalls: boolean) {
  const status = error.statusCode
  if (status == null || ![400, 404, 422, 501].includes(status)) return
  const data = error.data as { error?: { code?: unknown; param?: unknown } } | undefined
  const fields = [error.message, data?.error?.code, data?.error?.param]
    .filter(value => typeof value === 'string').map(value => value.slice(0, 3000)).join(' ')
  if (!/\btools?\b|tool[_ -](?:calls?|choice|use|result|definition)|function[_ -]?(?:call|schema|parameters)|schema for function|工具调用|函数调用/iu.test(fields)) return
  const reason = /tool_call_id|function_call_output|call_id|tool (?:message|result)|messages? with role|must (?:be followed|follow)|reasoning_content|工具调用记录/iu.test(fields) ? 'history'
    : /schema|additionalProperties|\bparameters\b|function_parameters|\brequired\b.{0,25}properties|strict mode|参数格式|工具定义/iu.test(fields) ? 'schema'
    : /tool_choice|parallel_tool_calls|tools?(?:\.\w|\[)/iu.test(fields) ? 'request'
    : /(?:does not support|unsupported|not supported|not available|not implemented|不支持).{0,30}(?:tools?\b|function[_ -]?call|工具调用|函数调用)|(?:tools?\b|function[_ -]?calling|工具调用|函数调用).{0,30}(?:not supported|not available|unsupported|不支持)/iu.test(fields) ? 'unsupported'
    : 'request'
  return new Error(directToolFailureText(reason, status, priorToolCalls))
}
