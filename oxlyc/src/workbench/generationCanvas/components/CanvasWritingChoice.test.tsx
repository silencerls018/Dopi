import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { analysisOnlyOption, writingSkillReply, type CanvasChatActivity, type CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { canvasClarificationHistory, canvasChoicePrompt, selectedCanvasChoice } from '../agent/canvasChatMessages'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

const rule = { id: 'writer-0', label: '夜景柔光', source: '画布技能库', value: writingSkillReply('user:private-id') }
const table = { id: 'writer-1', label: '按总表规则写词', source: '总表', value: writingSkillReply('') }
const question: CanvasChatQuestion = { id: 'q', originCanvasId: 'c', writingSkillPicker: true, sourceTitle: '第 2 集.docx',
  prompt: '本次全剧资产使用哪套写词规则？', options: [rule, table, analysisOnlyOption] }
const activity: CanvasChatActivity = { id: 'ask', kind: 'question', status: 'done', toolName: DRAMA_ANALYSIS_TOOL, label: '启动剧本资产拆解', question }
const echo = '补充 target 参数，使用 attachmentId 拆解。写词目录：夜景柔光、按总表规则写词。'
const message: WorkbenchAiMessage = { id: 'reply', role: 'assistant', status: 'done', content: echo, canvasActivity: [activity] }
function render(canvasActivity: CanvasChatActivity[], props?: Partial<WorkbenchAiMessage>) {
  return renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c" onQuestionReply={() => {}}
    message={{ ...message, canvasActivity, ...props }} />)
}

it.each(['streaming', 'done'] as const)('shows just the host card and script, even when the model echoes the catalog (%s)', status => {
  const html = render([activity], { status })
  expect(html).toContain('选择写词规则')
  expect(html).toContain('第 2 集.docx')
  expect(html).toContain('只拆清单，稍后写词')
  expect(html).not.toMatch(/attachmentId|target 参数|promptSkill|private-id|canvas-chat__body|ai-reply-action/)
})

it('keeps the selected label and the original document context but never renders the machine reply', () => {
  const selected = { ...activity, question: { ...question, answer: rule.id } }
  const html = render([selected])
  expect(html).toContain('已选择：夜景柔光')
  expect(html).not.toMatch(/attachmentId|promptSkill|private-id|只拆清单|<button/)
  const answer = { messageId: message.id, questionId: question.id, optionId: rule.id }
  const done = { ...message, canvasActivity: [selected] }
  expect(selectedCanvasChoice(done, canvasChoicePrompt(question.prompt, rule.value), answer)?.label).toBe(rule.label)
  const history: WorkbenchAiMessage[] = [{ id: 'user', role: 'user', content: '只拆第二集' }, done]
  expect(canvasClarificationHistory(history, 'c', answer)).toEqual([{ request: '只拆第二集', question: expect.stringContaining('第 2 集.docx') }])
  expect(canvasClarificationHistory(history, 'another', answer)).toEqual([])
})

it('does not offer analysis-only for rewrites or enable a different canvas to answer', () => {
  const rewrite = { ...activity, toolName: ASSET_PROMPT_REWRITE_TOOL, question: { ...question, sourceTitle: undefined, options: [table], originCanvasId: 'different' } }
  const html = render([rewrite])
  expect(html).toContain('改写资产提示词')
  expect(html).toContain('按总表规则写词')
  expect(html).toContain('disabled')
  expect(html).not.toContain('只拆清单')
})

it('preserves failures, other tools and unrelated replies', () => {
  expect(render([activity], { status: 'error', content: '连接中断' })).toContain('连接中断')
  expect(render([activity, { id: 'fee', kind: 'notice', status: 'done', toolName: 'oxlyc_generate', label: '提示', message: '请核对额度' }])).toContain('请核对额度')
  expect(render([], { content: '普通回复' })).toContain('普通回复')
})

it('retains a recovered step error without showing the internal retry or another directory', () => {
  const html = render([{ id: 'check', label: '核对操作范围', status: 'error', toolName: 'review', message: '请核对操作范围' }, activity])
  expect(html).toContain('请核对操作范围')
  expect(html).toContain('选择写词规则')
  expect(html).not.toMatch(/attachmentId|target 参数|查看助手原回复/)
})

it('handles legacy cards and long name-only notices without inventing action IDs', () => {
  const notice: CanvasChatActivity = { ...activity, kind: 'notice', question: undefined, message: '全剧资产使用哪套写词规则？夜景柔光、清晨。请回复名称，也可以回复「只拆清单」。' }
  const html = render([notice])
  expect(html).toContain('夜景柔光\n清晨')
  expect(html).not.toMatch(/attachmentId|<button/)
  const old = { ...activity, question: { ...question, writingSkillPicker: undefined, answer: rule.id,
    options: [{ ...rule, value: '本次全剧资产写词使用 promptSkill="user:private-id"（夜景柔光）。' }, analysisOnlyOption] } }
  expect(render([old])).not.toContain('promptSkill')
  expect(render([{ ...notice, message: '本次全剧资产有 50 个写词选项。请从聊天中的列表回复名称。' }],
    { content: '唯一留存的完整列表' })).toContain('唯一留存的完整列表')
})
