import { expect, it } from 'vitest'
import { assetFeedbackMode, isCardImageGeneration } from '../../../../electron/shared/canvasAssetFeedback'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { canvasPromptTask } from './canvasPromptTask'
import { assetCardFollowup } from './assetCardFollowup'
import { canvasTaskPlan } from './canvasTaskPlan'

const original = '我想把资产库里的邀请函道具改成这个形状。也就是说，你把必要的提示词帮我以图生图的形式填写到下面，用这张图做底图，然后用豆包再给我重新生成一个'
const image = { id: 'i', kind: 'image' as const, contentType: 'image/png', status: 'ready' as const, fileName: 'shape.png',
  url: 'oxlyc-local://asset/p/.oxlyc/media/i.png', sizeBytes: 0, source: { projectId: 'p', canvasId: 'c', nodeId: 'base' } }
const user: WorkbenchAiMessage = { role: 'user', content: original, id: 'u', canvasRequest: { canvasId: 'c' }, attachments: [image] }
const options = ['烫金慈善晚宴邀请函（3视图）', '烫金慈善晚宴邀请函'].map((label, i) => ({
  id: 'prop-' + i, label, value: '所指资产卡「' + label + '」[prop-' + i + ']',
}))
const prompt: WorkbenchAiMessage = { role: 'assistant', id: 'a', content: '选择资产卡', status: 'done', canvasActivity: [
  { toolName: 'canvas.feedback', id: 'pick', label: '选择资产卡', kind: 'question', status: 'done',
    question: { promptTarget: true, directionCanvasId: 'c', originCanvasId: 'c', id: 'q', prompt: '哪张？', options } },
  { toolName: 'canvas.feedbackCard', id: 'card', label: '等待确认', feedbackCanvasId: 'c', status: 'done', cardNameRequested: true },
] }
const task = { canvasId: 'c', history: [user, prompt], nodes: [], selected: [], text: '邀请函，我说的是邀请函' }

it('carries the actual image and whole original instruction across disambiguation without a model turn', () => {
  const answer = canvasPromptTask(task)
  expect(answer.feedback?.mode).toBe('cardGenerate')
  expect(answer.instruction).toBe(original)
  expect(answer.cardImages).toEqual([image])
  const missed = { ...prompt, canvasActivity: prompt.canvasActivity?.slice(1) }
  expect(canvasPromptTask({ ...task, history: [user, missed] }).cardImages).toEqual([image])
  expect(canvasPromptTask({ ...task, history: [user, { ...prompt, status: 'error' }] }).cardImages).toBeUndefined()
  expect(canvasPromptTask({ ...task, canvasId: 'other' }).cardImages).toBeUndefined()
  expect(canvasPromptTask({ ...task, fresh: true }).cardImages).toBeUndefined()
  expect(canvasPromptTask({ ...task, text: '请帮我整理画布' }).cardImages).toBeUndefined()
  expect(canvasPromptTask({ ...task, text: '不生成了，先只给我看提示词' }).feedback?.mode).not.toBe('cardGenerate')
})

it.each([['普通版', 1], ['选三视图的', 0], ['第二个', 1], ['第二张', 1], ['选第２张', 1], ['用原版吧', 1]] as const)(
  'resolves %s against the displayed choices only', (text, index) => {
    expect(assetCardFollowup(task.history, 'c', text)?.option?.id).toEqual(options[index].id)
  })

it.each(['是月亮，不画了', '是月亮，不画了，给我写首诗', '我选月亮，但是改成黑白', '我说的是月亮，但现在先写首诗',
  '换个话题，帮我写首关于月亮的诗', '不改了，帮我写一首关于月亮的诗', '帮我写首诗', '帮我写一个提示词',
  '第二张，先等等', '第二张，不要提交', '月亮，先别保存', '选月亮，改为粉色', '是月亮，等我确认', '不画了',
  '明天星期几', '4 加 3 等于几', '请将画布的节点全部排好', '讲个故事，月亮和小猫', 'stop', '我选月亮加一片海', '我选月亮这次要蓝色'])(
  'keeps %s intact instead of inheriting a previous card action', text => {
    const picker = structuredClone(prompt)
    picker.canvasActivity![0].question!.options = ['牡丹', '月亮'].map((label, i) => ({
      id: 'c' + i, label, value: '所指资产卡「' + label + '」[c' + i + ']',
    }))
    for (const start of [user, { ...user, attachments: undefined, content: '帮我改一下资产卡的提示词' }]) {
      const next = { ...task, text, projectId: 'p', history: [start, picker] }
      const result = canvasPromptTask(next)
      expect(result.instruction).toBe(text)
      expect(result.cardImages).toBeUndefined()
      expect(result.feedback?.cardReply).toBeUndefined()
      expect(['cardGenerate', 'cardWrite']).not.toContain(result.feedback?.mode)
      expect(canvasTaskPlan(next).local).toBeUndefined()
      const noButtons = { ...picker, canvasActivity: picker.canvasActivity?.slice(1) }
      expect(canvasPromptTask({ ...next, history: [start, noButtons] }).instruction).toBe(text)
    }
  })

it('does not use the result ordinal handler for card button answers or stale choices', () => {
  const next = { ...task, text: '第二张', projectId: 'p' }
  expect(canvasTaskPlan(next).local).toBeUndefined()
  expect(canvasPromptTask(next).feedback?.cardReply?.option).toEqual(options[1])
  const choice = { messageId: 'a', questionId: 'q', optionId: options[1].id }
  const text = '关于“哪张？”：' + options[1].value
  expect(canvasPromptTask({ ...next, text, choice }).feedback?.mode).toBe('cardGenerate')
  expect(canvasPromptTask({ ...next, choice, text: '不画了' }).error).toBeTruthy()
  expect(canvasPromptTask({ ...next, text, choice, fresh: true }).error).toBeTruthy()
})

it.each(['只给我写图生图提示词，先不生成', '用豆包重新生成一个提示词', '之前重新生成一张失败了',
  '用豆包重新生成一个要花多少钱？', '我没让你重新生成一张', '用豆包重新生成一个，先等我确认',
  '用豆包重新生成一张，算了', '能不能换个形状重新生成一张', '改成圆形，然后把图生图提示词贴给我'])(
  'does not grant generation for %s', suffix => {
    const request = '资产库里的邀请函用这张图做底图，' + suffix
    expect(isCardImageGeneration(request)).toBe(false)
    expect(assetFeedbackMode(request, true)).not.toBe('cardGenerate')
  })

it('does not reopen a paid task from a stale card button or a completed assistant turn', () => {
  const choice = { messageId: 'a', questionId: 'q', optionId: 'prop-1' }
  const next: WorkbenchAiMessage = { role: 'assistant', id: 'last', status: 'done', content: '已完成' }
  expect(canvasPromptTask({ ...task, choice, history: [...task.history, user, next] }).error).toBeTruthy()
  expect(canvasPromptTask({ ...task, history: [user, next] }).feedback?.mode).not.toBe('cardGenerate')
  expect(canvasPromptTask({ ...task, choice, canvasId: 'other' }).feedback?.mode).not.toBe('cardGenerate')
})
