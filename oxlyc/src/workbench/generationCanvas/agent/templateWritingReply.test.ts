import { expect, it } from 'vitest'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import { canvasWritingFilter } from '../../../../electron/shared/canvasWritingFilter'
import { turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { conversationScope } from './canvasConversationScope'
import { templateWritingReply } from './templateWritingReply'

const question = { id: 'q', originCanvasId: 'c', prompt: '本次全剧资产使用哪套写词规则？', writingSkillPicker: true as const,
  options: [{ id: 'writer-0', label: '总表', value: '本次全剧资产写词使用 promptSkill=""。' }] }
const history: WorkbenchAiMessage[] = [
  { role: 'user', id: 'u', content: '给资产库里未出图的场景和道具补齐提示词', canvasRequest: { canvasId: 'c' } },
  { role: 'assistant', id: 'a', content: '', status: 'done',
    canvasActivity: [{ id: 'ask', label: '选规则', toolName: ASSET_PROMPT_REWRITE_TOOL, status: 'done', kind: 'question', question }] },
]
const text = '不用选 Skill，用我这个模板来写提示词：\n主体、衣着、镜头。\n示例：出图。'
const input = { canvasId: 'c', text, history }

it('continues the active asset picker on a typed custom template and keeps the original batch filter', () => {
  expect(turnPurpose(text.split('：', 1)[0]).textTask).toBe(true)
  expect(conversationScope({ ...input, previousCanvasId: null })).toEqual({})
  const instruction = templateWritingReply(input)!
  expect(instruction).toContain(JSON.stringify(text))
  expect(turnPurpose(instruction)).toMatchObject({ readOnly: false, noMedia: true, noDelete: true, noCreate: true, renders: false })
  expect(canvasWritingFilter(instruction)).toEqual({ categories: ['scene', 'prop'], missing: 'image' })
  const analysis = [{ ...history[0], content: '帮我拆资产，并写词' },
    { ...history[1], canvasActivity: [{ ...history[1].canvasActivity![0], toolName: DRAMA_ANALYSIS_TOOL }] }]
  expect(templateWritingReply({ ...input, history: analysis, text: '不用选skill，用我这个模板来写' })).toContain('用户自定义模板')
})

it('cannot grant a typed continuation for an expired question, a different task, or a read-only request', () => {
  for (const other of [{ fresh: true }, { attachedId: 'node' }, { choice: {} }, { canvasId: 'other' }, { history: [] },
    { history: [{ ...history[0], content: '只在聊天里写提示词' }, history[1]] },
    { history: [history[0], { ...history[1], truncated: true }] },
    { history: [history[0], { ...history[1], canvasActivity: [{ ...history[1].canvasActivity![0], question: { ...question, answer: 'writer-0' } }] }] },
    { text: '用我的模板写提示词，只贴给我' }, { text: '用我的模板写提示词：先不要保存' }, { text: '用我的模板写提示词可以吗？' }]) {
    expect(templateWritingReply({ ...input, ...other })).toBeUndefined()
  }
})
