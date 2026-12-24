import { expect, it } from 'vitest'
import { assertReviewedCanvasAction, canvasActionEffects, readCanvasRequestIntent } from './canvasRequestIntent'

it('grounds an action in actual user text, preserves named-node scope and checks every operation in a batch', () => {
  const input = { userQuote: '移动这两个节点', target: '选中的两个镜头', effects: ['layout'], nodeIds: ['a', 'b'] }
  expect(() => readCanvasRequestIntent(input, '先说说方案')).toThrow('用户消息')
  const plan = readCanvasRequestIntent(input, '请移动这两个节点')
  const move = { type: 'layout', nodeIds: ['a', 'b'] }
  expect(() => assertReviewedCanvasAction(plan, 'canvas.edit', { operations: [move] })).not.toThrow()
  for (const op of [{ ...move, nodeIds: ['other'] }, { type: 'organize_by_category' },
    { type: 'organize_by_category', mode: 'flow', nodeIds: ['a'] }, { type: 'update', nodeId: 'a', prompt: '覆盖' }]) {
    expect(() => assertReviewedCanvasAction(plan, 'canvas.edit', { operations: [move, op] })).toThrow()
  }
  expect(() => assertReviewedCanvasAction(plan, 'generate', { nodeId: 'b' })).toThrow()
})

it('allows discovery and distinguishes creating, placing and querying subprojects', () => {
  for (const [method, args] of [['canvas.scene', { request: { action: 'list' } }], ['canvas.control', { action: 'get_view' }],
    ['drama.analysis', { action: 'status' }], ['scene.blocking', { request: { action: 'read' } }]] as const)
    expect(() => assertReviewedCanvasAction(undefined, method, args)).not.toThrow()
  expect(canvasActionEffects('canvas.scene', { request: { action: 'place', nodeIds: ['a'], drafts: [{}] } })).toEqual(['layout', 'create'])
})

it('separates view changes from layout while keeping the selected IDs, undo and graph effects scoped', () => {
  const plan = readCanvasRequestIntent({
    userQuote: '建道具', target: '道具', effects: ['create'], nodeIds: ['known'],
  }, '建道具')
  for (const action of ['switch_category', 'select', 'set_view', 'fit_view']) {
    const call = { action, nodeIds: ['known'] }
    expect(canvasActionEffects('canvas.control', call)).toEqual(['navigate'])
    expect(() => assertReviewedCanvasAction(plan, 'canvas.control', call)).not.toThrow()
    expect(() => assertReviewedCanvasAction(undefined, 'canvas.control', call)).toThrow('尚未核对')
  }
  for (const nodeIds of [[], ['elsewhere']])
    expect(() => assertReviewedCanvasAction(plan, 'canvas.control', { action: 'select', nodeIds })).toThrow('节点范围')
  const view = readCanvasRequestIntent({ userQuote: '聚焦', target: '画布', effects: ['navigate'] }, '聚焦')
  for (const action of ['undo', 'redo'])
    expect(() => assertReviewedCanvasAction(view, 'canvas.control', { action, request: { action: 'get_view' } })).toThrow('尚未核对')
  expect(() => assertReviewedCanvasAction(view, 'canvas.edit', { operations: [{ type: 'layout' }] })).toThrow('尚未核对')
  expect(() => assertReviewedCanvasAction(view, 'canvas.addNodes', { nodes: [{}] })).toThrow('尚未核对')
})

it('allows a new picture beside a reviewed shot and validates the video bound to a blocking draft', () => {
  const plan = readCanvasRequestIntent({
    userQuote: '画本镜的站位图', target: '镜中被掀开的幕帘', effects: ['create', 'generate'], nodeIds: ['curtain'],
  }, '请画本镜的站位图')
  expect(() => assertReviewedCanvasAction(plan, 'canvas.addNodes', {
    nodes: [{ kind: 'image', title: '站位图' }],
  })).not.toThrow()
  const place = (videoId: string) => assertReviewedCanvasAction(plan, 'canvas.scene', {
    request: { action: 'place', drafts: [{ blockingForVideoNodeId: videoId }] },
  })
  const generate = (videoId: string) => assertReviewedCanvasAction(plan, 'generate', {
    nodeId: 'new-image', blockingForVideoNodeId: videoId,
  })
  expect(() => place('curtain')).not.toThrow()
  expect(() => generate('curtain')).not.toThrow()
  expect(() => place('another-shot')).toThrow('节点范围')
  expect(() => generate('another-shot')).toThrow('节点范围')
  expect(() => assertReviewedCanvasAction(plan, 'canvas.deleteNodes', { nodeIds: ['curtain'] })).toThrow('尚未核对')
})
