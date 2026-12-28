import { afterEach, expect, it } from 'vitest'
import { setUiTextLocale } from '../../../../electron/i18n/uiText'
import { directToolFailure } from '../../../../electron/ai/directCanvas/toolError'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { directToolErrors } from '../../../../electron/shared/directCanvasErrors'
import { directToolFailureDisplay, directToolFailureReply } from './directToolFailureReply'
import { directCanvasHistory } from './directCanvasHistory'

const user: WorkbenchAiMessage = { id: 'u', role: 'user', content: '拆资产', createdAt: 1,
  canvasRequest: { canvasId: 'c', directVendorKey: 'service' } }
const failure: WorkbenchAiMessage = { id: 'a', role: 'assistant', createdAt: 2, status: 'error',
  content: 'Dopi：当前 API 拒绝了工具调用，请换用支持工具调用的模型。',
  canvasActivity: [{ id: 'boards', kind: 'notice', label: '场次画布已就绪', toolName: 'canvas.scriptBoards',
    message: '沿用 57 个场次画布', status: 'done' }] }
const question = '你要调用什么工具才拒绝了呀？'
const explain = (message: string, reply = failure) => directToolFailureReply(message, [user, reply], 'c', 'service')

afterEach(() => setUiTextLocale('zh-CN'))

it('explains current and legacy tool failures in the UI language, without exposing provider data', () => {
  setUiTextLocale('en')
  const error = directToolFailure({ statusCode: 400,
    message: 'Model does not support tools: secret-sample' } as Parameters<typeof directToolFailure>[0], false)
  expect(error?.message).toContain('does not support tool calls (HTTP 400)')
  expect(error?.message).toContain('No canvas tool has run yet.')
  expect(error?.message).not.toMatch(/secret-|\p{Script=Han}/u)
  const english = { ...failure, content: 'Dopi: ' + error?.message }
  const answer = explain('Why did the tool fail?', english)
  expect(answer).toContain('does not support tool calls')
  expect(answer).toContain('Scene canvases ready')
  expect(answer).toContain('did not retry')
  expect(answer).not.toMatch(/secret-|\p{Script=Han}/u)
  expect(explain('Why?')).toContain('Check the tool settings')
  expect(directToolFailureDisplay(failure.content)).toContain('Dopi: The API rejected the tool request.')
  expect(explain('Why? Retry.', english)).toBeUndefined()
  setUiTextLocale('zh-CN')
  expect(explain('为什么？', english)).toContain('上次使用的接口不支持工具调用')
  expect(directToolFailureDisplay('原文\n\n' + english.content)).toContain('原文\n\nDopi：模型接口不支持工具调用（HTTP 400）')
  expect(directToolFailureDisplay(english.content + ' extra')).toBe(english.content + ' extra')
})

it('preserves the warning about previous tool activity when the API rejects the history', () => {
  setUiTextLocale('en')
  const error = directToolFailure({ statusCode: 422,
    message: 'Missing tool_call_id: private-data' } as Parameters<typeof directToolFailure>[0], true)
  expect(error?.message).toContain('rejected the tool call history')
  expect(error?.message).toContain('Check the activity log before retrying.')
  expect(error?.message).not.toContain('private-data')
  expect(explain('What happened?', { ...failure, content: 'Dopi：' + error?.message })).toContain('multi-turn tool use')
})

it('explains the API refusal and local script preparation without replaying a failed turn', () => {
  const reply = explain(question)
  expect(reply).toContain('查询有哪些画布操作')
  expect(reply).toContain('执行选定的操作')
  expect(reply).toContain('在本地完成的准备步骤')
  expect(reply).toContain('无法确认是哪项操作被拒绝')
  expect(directCanvasHistory([user, failure], 'c')).toEqual([])
})

it.each([
  [directToolErrors.schema, '说明格式'],
  [directToolErrors.history, '后续对话'],
  [directToolErrors.request, '无法确定'],
  [directToolErrors.unsupported, '不支持工具调用'],
])('recognizes %s while keeping streamed text and diagnostics private', (label, expected) => {
  const reply = explain('为什么？', { ...failure, content: 'private-source\n\nDopi：' + label + '（HTTP 400）。private-details',
    canvasActivity: [{ id: 'step', toolName: 'oxlyc_read_canvas', status: 'done', label: '读取画布' }] })
  expect(reply).toContain(expected)
  expect(reply).toContain('以执行记录为准')
  expect(reply).not.toMatch(/private-|场次画布|没有具体工具/u)
})

it.each([
  '为什么拒绝工具调用？接着拆资产', '哪个工具失败了，请重试一次', '根据这个文件告诉我什么工具失败了',
  '画布里哪个工具报错了？', '工具调用失败了，继续执行', '为什么不支持工具？请帮我导出文件',
  '你要调用什么工具？再看看附件', '为什么昨天失败？继续', 'Why was the tool rejected? Retry.',
  '总结这段话\n你要调用什么工具才拒绝了？', '工具调用失败了', '给我一份 MD 文件', '翻译工具调用失败是什么意思',
  '为什么他会失败？', '小王为什么拒绝了？',
])('does not consume other tasks or sources: %s', text => expect(explain(text)).toBeUndefined())

it('ignores unrelated failures, stale answers, other services and other canvases', () => {
  expect(explain(question, { ...failure, status: 'done' })).toBeUndefined()
  expect(explain(question, { ...failure, content: 'Dopi：直连模型授权失败，请检查 API 密钥和模型权限。' })).toBeUndefined()
  expect(directToolFailureReply(question, [user, failure, user], 'c', 'service')).toBeUndefined()
  expect(directToolFailureReply(question, [user, failure], 'c', 'other')).toBeUndefined()
  expect(directToolFailureReply(question, [user, failure], 'other', 'service')).toBeUndefined()
  expect(directToolFailureReply(question, [user, failure], 'c')).toBeUndefined()
})
