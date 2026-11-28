import { expect, it } from 'vitest'
import { canvasChatOperation, canvasChatReceipt } from './canvasChatReceipts'
const scope = { projectId: 'p', canvasId: 'c' }

it('links only actual created nodes and group receipts, never names or prose from a response', () => {
  expect(canvasChatReceipt(scope, 'canvas.addNodes', { nodes: [{ title: '同名.md' }, { title: '同名.md' }] }, { ids: ['one', 'two'] }).references)
    .toEqual([{ ...scope, kind: 'node', id: 'one', label: '同名.md' }, { ...scope, kind: 'node', id: 'two', label: '同名.md' }])
  expect(canvasChatReceipt(scope, 'canvas.edit', { operations: [{ type: 'group', name: '角色组' }, { type: 'duplicate' }] },
    { results: [{ groupId: 'group-one' }, { copies: { original: 'copy-one' } }] }).references)
    .toEqual([{ ...scope, kind: 'group', id: 'group-one', label: '角色组' }, { ...scope, kind: 'node', id: 'copy-one' }])
  expect(canvasChatReceipt(scope, 'canvas.read', {}, { nodes: [{ id: 'existing' }], text: '已生成 result.png' }).references).toBeUndefined()
  expect(canvasChatReceipt(scope, 'canvas.deleteNodes', {}, { deleted: ['gone'] }).references).toBeUndefined()
})

it('distinguishes real generation success, rejection, failure and still-pending returns', () => {
  expect(canvasChatReceipt(scope, 'generate', {}, { status: 'succeeded', nodeId: 'output', assets: [{ url: 'secret-url' }] }))
    .toEqual({ status: 'done', references: [{ ...scope, kind: 'node', id: 'output' }] })
  for (const status of ['failed', 'queued', 'unknown']) {
    expect(canvasChatReceipt(scope, 'generate', {}, { status, nodeId: 'not-complete' })).toMatchObject({ status: 'error' })
    expect(canvasChatReceipt(scope, 'generate', {}, { status, nodeId: 'not-complete' }).references).toBeUndefined()
  }
  expect(canvasChatReceipt(scope, 'generate', {}, { status: 'failed', error: '数量不符合模型要求', nodeId: 'not-complete' }))
    .toEqual({ status: 'error', message: '数量不符合模型要求' })
  expect(canvasChatReceipt(scope, 'canvas.addNodes', {}, { ids: [], cancelled: true }).status).toBe('cancelled')
  expect(canvasChatReceipt(scope, 'canvas.setPrompt', { nodeId: 'n' }, { changed: false }).references).toBeUndefined()
  expect(canvasChatOperation('canvas.edit', { operations: [{ type: 'layout' }] }).label).toBe('排列画布节点')
})

it('labels real skill loading without turning instructions into a generated artifact', () => {
  expect(canvasChatOperation('canvas.skill', { name: 'scene-reference' })).toEqual({ toolName: 'oxlyc_load_canvas_skill', label: '读取专业技能：场景参考' })
  expect(canvasChatReceipt(scope, 'canvas.skill', { name: 'scene-reference' }, { name: 'scene-reference', title: '场景参考', content: '已生成画面', version: 'hash', ids: ['not-a-node'] })).toEqual({ status: 'done' })
})

it('reports pending delivery honestly and links every materialized batch node only after delivery', () => {
  expect(canvasChatReceipt(scope, 'generate', {}, { status: 'delivery_pending', generationStatus: 'succeeded', error: '已生成 4 份结果，交付待恢复', assets: [1, 2, 3, 4] }))
    .toEqual({ status: 'error', message: '已生成 4 份结果，交付待恢复' })
  const receipt = canvasChatReceipt(scope, 'generate', {}, { status: 'succeeded', nodeId: 'one', nodeIds: ['one', 'two', 'three', 'four'] })
  expect(receipt.references?.map(reference => reference.id)).toEqual(['one', 'two', 'three', 'four'])
})
