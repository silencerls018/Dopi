import { expect, it } from 'vitest'
import { canvasReplyChoices } from './canvasReplyChoices'

it.each([
  ['我找到了两个版本。\n你指哪一个？\nA. 白天版\nB. 夜景版', '我找到了两个版本。', ['白天版', '夜景版']],
  ['- 按场次\n- 按地点\n你想选哪种？', '', ['按场次', '按地点']],
  ['你是想移动选中的镜头，还是整理整张画布？', '', ['移动选中的镜头', '整理整张画布']],
])('recovers only the choices explicitly offered in a finished reply', (text, body, labels) => {
  const result = canvasReplyChoices(text as string, 'scene')
  expect(result?.body).toBe(body)
  expect(result?.question.originCanvasId).toBe('scene')
  expect(result?.question.options.map(option => option.value)).toEqual(labels)
})

it.each(['备选方案\n1. 移动节点\n2. 删除节点', '你想选择哪一个？', '```text\n你想选哪个？\n1. A\n2. B\n```',
  '你希望如何分组？\n1. A\n2. A', '你希望如何分组？\n' + Array.from({ length: 7 }, (_, i) => (i + 1) + '. 组' + i).join('\n')])(
  'leaves ordinary prose, code examples and incomplete choice lists intact', text => expect(canvasReplyChoices(text, 'scene')).toBeUndefined())
