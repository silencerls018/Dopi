import { expect, it, vi } from 'vitest'
import { acceptCanvasIntentSteer, assertCanvasAssistantAction, beginCanvasAssistantTurn, observeCanvasAssistantCall, scopedCanvasParams } from './canvasAssistantScope'
import { canvasChatReceipt } from './canvasChatReceipts'
import { assetFeedbackMode } from '../shared/canvasAssetFeedback'
import { turnPurpose } from '../shared/canvasTurnPurpose'

vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))
const scope = { projectId: 'test', canvasId: 'canvas', threadId: 'turn' }
function call(method: string, args: Record<string, unknown> = {}) {
  const params = scopedCanvasParams(scope, method, args)
  assertCanvasAssistantAction(params, method)
  return params
}

it.each([
  '如何修改资产卡小雨的提示词？', '请用英文翻译“修改资产卡小雨的提示词”',
  '如何修改资产卡小雨的提示词并保存到资产库？', '写一篇关于如何修改资产卡月亮的提示词的教程', '给我讲讲，画布上怎么删除节点和连线？',
  '我说的是月亮，不画了', '换个话题，帮我写首关于月亮的诗', '不改了，帮我写一首关于月亮的诗',
  '只解释如何生成图片，不要实际生成', '只解释如何删除A，不要实际删除', '请只给文字，不要生成任何图片，不要改动任何节点',
  '根据选中的节点写诗，其他不要动', '翻译成英文：这张图太丑了', 'How do I delete all nodes?',
])('even a stale card scope and valid card version cannot write for %s', async message => {
  expect(turnPurpose(message).readOnly).toBe(true)
  expect(assetFeedbackMode(message, true)).not.toBe('cardWrite')
  const end = beginCanvasAssistantTurn({ ...scope, message, assetFeedback: 'cardWrite', assetFeedbackCardId: 'moon' })
  const method = 'drama.rewritePrompts'
  try {
    const read = call(method, { action: 'read_card', assetId: 'moon' })
    await observeCanvasAssistantCall(scope, method, read, async () => ({ status: 'card_ready', assetId: 'moon', version: 'r1' }))
    expect(() => call(method, { action: 'update_card', assetId: 'moon', version: 'r1', edits: { original: '新词' } })).toThrow()
    for (const op of ['canvas.setPrompt', 'canvas.addNodes', 'canvas.deleteNodes', 'generate'])
      expect(() => call(op)).toThrow()
  } finally { end() }
})

it.each([
  '修改选中节点的提示词，把衣服改成红色，不生成图片',
  '请修改选中的节点的提示词，先不要生成',
  '把选中节点的提示词改为红衣，不要出图',
  '把选中节点的提示词改成红衣，别花钱生成',
  '优化选中节点的提示词后直接保存，不要生成',
  '把这几个节点中的提示词都翻译成英文并写回，不出图',
])('does not turn a prohibition on spending into a prohibition on editing for %s', message => {
  expect(assetFeedbackMode(message, true)).toBeUndefined()
  const end = beginCanvasAssistantTurn({ ...scope, message })
  try {
    expect(() => call('canvas.setPrompt', { nodeId: 'n' })).not.toThrow()
    expect(() => call('generate')).toThrow()
  } finally { end() }
})

it('allows creating a prompt node but respects both prohibitions', () => {
  const message = '新建一个图片节点并写入提示词，不要生成图片，也别删除其他节点'
  const end = beginCanvasAssistantTurn({ ...scope, message })
  try {
    expect(() => call('canvas.addNodes')).not.toThrow()
    expect(() => call('canvas.deleteNodes')).toThrow()
    expect(() => call('generate')).toThrow()
  } finally { end() }
})

it('a mid-turn cancellation blocks a previously open turn', () => {
  const end = beginCanvasAssistantTurn({ ...scope, message: '帮我生成一张图片' })
  try {
    acceptCanvasIntentSteer(scope)('算了，不画了')
    expect(() => call('generate')).toThrow()
    expect(() => call('canvas.addNodes')).toThrow()
  } finally { end() }
})

it('does not reopen project reads during history recall', () => {
  const end = beginCanvasAssistantTurn({ ...scope, message: '我刚才问了什么？', assetFeedback: 'history' })
  try { expect(() => call('canvas.read')).toThrow() } finally { end() }
})

it('reports actual new edges and does not mark skipped connections as completed', () => {
  const result = (edgeIds: string[], reason?: string) =>
    canvasChatReceipt(scope, 'canvas.connect', {}, { edgeIds, skipped: reason ? [{ reason }] : [] })
  expect(result(['e1', 'e2'])).toMatchObject({ status: 'done', message: '新增 2 条连线' })
  expect(result([], '重复连线')).toMatchObject({ status: 'error', message: '新增 0 条连线，跳过 1 条（重复连线）' })
  expect(result(['e1'], '不能自连')).toMatchObject({ status: 'error', message: '新增 1 条连线，跳过 1 条（不能自连）' })
})
