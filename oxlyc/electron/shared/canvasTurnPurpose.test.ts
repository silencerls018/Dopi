import { expect, it } from 'vitest'
import { turnPurpose } from './canvasTurnPurpose'

it.each([
  '不要改动已有节点，给第3场新建视频节点',
  '请新建两个图片节点，不要碰现有的节点',
  '别动原有节点，按场写入画布',
])('allows new drafts while protecting existing nodes for %s', text => {
  expect(turnPurpose(text)).toMatchObject({ readOnly: false, noEditExisting: true, noMedia: true })
})

it.each([
  '按场写入画布，每场只要草稿，暂时不要生成视频',
  '请在当前画布上新建视频节点，只要草稿',
  '按照剧本分场在画布上写视频提示词',
  '写视频提示词，放到对应场次',
  '按剧本新建视频节点，做完告诉我怎么修改',
  '先在画布上新建三个视频节点，再告诉我怎么调整',
  '创建一个视频节点，顺便告诉我会不会扣费',
])('keeps a canvas delivery separate from rendering or an extra explanation for %s', text => {
  expect(turnPurpose(text)).toMatchObject({ creates: true, textTask: false, chatOnly: false, readOnly: false, noMedia: true })
})

it.each([
  '不要改动已有节点',
  '新建节点，先不要改动画布',
  '不要改动已有节点，禁止操作画布，给第3场新建视频节点',
  '参考画布上的猫，写个视频提示词',
  '每场只要草稿',
  '按场写视频提示词，每场只要草稿',
  '按场写入画布，只在聊天中发给我',
  '请问怎么在画布上写视频提示词？',
  '我想新建一个视频节点，应该怎么修改？',
  '新建一个视频节点，会不会扣费？',
  '如果新建一个视频节点，做完告诉我怎么修改？',
  '解释一下“新建节点，做完告诉我怎么修改”是什么意思',
  '分析这段剧本\n1-1 日 外\n甲：请新建节点，做完告诉我怎么修改。',
  '取消任务',
  '新建一个视频节点，做完告诉我怎么修改。算了，停止任务。',
])('does not infer canvas permission from a question, draft or refusal for %s', text => {
  expect(turnPurpose(text).readOnly).toBe(true)
})

it('retains all explicit restrictions on a mixed request', () => {
  expect(turnPurpose('新建两个节点，做完告诉我怎么修改，不要删节点，也别生成图片。'))
    .toMatchObject({ readOnly: false, noMedia: true, noDelete: true })
})

it('does not confuse a media question with permission to spend', () => {
  const edit = turnPurpose('给全剧新建视频节点，先不做1-4，做完告诉我怎么生成视频')
  expect(edit).toMatchObject({
    followupCommand: '给全剧新建视频节点，先不做1-4', readOnly: false, noMedia: true, renders: false,
  })
  expect(turnPurpose('给全剧新建视频节点，然后生成视频，做完告诉我怎么修改'))
    .toMatchObject({ readOnly: false, noMedia: false, renders: true })
})
