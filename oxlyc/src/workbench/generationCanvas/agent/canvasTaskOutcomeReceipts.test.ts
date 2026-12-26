import { expect, it, vi } from 'vitest'
import { canvasChatOperation, canvasChatReceipt } from '../../../../electron/capabilityCore/canvasChatReceipts'
import { editProjectCanvas } from '../../../../electron/capabilityCore/canvasEditing'
import { deleteProjectNodes } from '../../../../electron/capabilityCore/projectCanvasOperations'
import type { CanvasSnapshot } from '../../../../electron/capabilityCore/canvasGraph'
import { sanitizeCanvasChatActivities, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { assertCanvasReplyDelivered, verifiedTaskReply } from './canvasTaskOutcome'

const scope = { projectId: 'p', canvasId: 'c' }
function board(count = 3) {
  let snapshot: CanvasSnapshot = {
    capabilityCanvasId: scope.canvasId,
    nodes: Array.from({ length: count }, (_, index) => ({
      id: 'n' + index, kind: 'image', title: '旧名', position: { x: 500 * index, y: 0 },
    })),
    edges: [{ id: 'e', source: 'n0', target: 'n1' }],
  }
  return {
    readDoc: async () => snapshot,
    apply: vi.fn(async (next: CanvasSnapshot) => { snapshot = next }),
    confirmPlan: vi.fn(), confirmSpend: vi.fn(),
  }
}

function receipt(method: string, params: Record<string, unknown>, result: unknown, id = 'op') {
  const event = { id, ...canvasChatOperation(method, params), ...canvasChatReceipt(scope, method, params, result) }
  const [saved] = sanitizeCanvasChatActivities(JSON.parse(JSON.stringify([event])))
  expect(saved).toEqual(event)
  return saved
}
function reply(request: string, events: CanvasChatActivity[], selectedNodeIds?: string[], text = '已完成。') {
  return verifiedTaskReply({ request, reply: text, events, selectedNodeIds, canvasId: scope.canvasId })
}

it('distinguishes a dry-run from a committed deletion through mutation, activity, storage and final reply', async () => {
  const gateway = board()
  const nodeIds = ['n0']
  const request = '删除选中的节点'
  const preview = receipt('canvas.deleteNodes', { nodeIds, dryRun: true },
    await deleteProjectNodes(gateway, nodeIds, true, { dryRun: true }), 'preview')
  expect(gateway.apply).not.toHaveBeenCalled()
  expect(preview).toMatchObject({ status: 'done', mutation: { state: 'preview' } })
  expect(() => assertCanvasReplyDelivered('', [preview])).not.toThrow()
  for (const claim of ['已完成。', '我已删除选中的节点。', '已删除它。', '全部完成了！', '删除成功。', 'Done.']) {
    expect(reply(request, [preview], nodeIds, claim)).toBe('已预览影响，未修改画布。')
  }
  expect(reply(request, [{ ...preview, mutation: undefined }], nodeIds)).toContain('未修改画布')
  expect(reply(request, [preview], nodeIds, '已预览删除节点的影响。')).toBe('已预览删除节点的影响。')
  const deleted = receipt('canvas.deleteNodes', { nodeIds, dryRun: false },
    await deleteProjectNodes(gateway, nodeIds, true, { dryRun: false }))
  expect(gateway.apply).toHaveBeenCalledOnce()
  expect(deleted.references).toBeUndefined()
  expect(sanitizeCanvasChatActivities([deleted, { ...deleted, status: 'running' }])).toEqual([deleted])
  expect(reply(request, [preview, deleted], nodeIds)).toBe('已完成。')
  expect(reply(request, [deleted], ['n1'])).toContain('选中节点对应')
  expect(reply('删除两个节点', [deleted, { ...deleted, id: 'retry' }])).toContain('仅核实了 1 项')
})

it('checks actual changed IDs in a mixed atomic edit without counting a duplicate or unchanged update as a rename', async () => {
  const gateway = board()
  const operations = [
    { type: 'update', nodeId: 'n0', title: '新名' },
    { type: 'update', nodeId: 'n1', title: '旧名' },
    { type: 'duplicate', nodeIds: ['n1'] },
    { type: 'disconnect', edgeIds: ['e'] },
  ]
  const params = { operations, dryRun: false }
  const event = receipt('canvas.edit', params, await editProjectCanvas(gateway, operations, params))
  expect(event.mutation).toEqual({
    state: 'applied', canvasId: 'c', edited: ['n0'], created: [(await gateway.readDoc()).nodes.at(-1)?.id], disconnected: true,
  })
  expect(reply('更新选中的节点', [event], ['n0', 'n1'])).toContain('仅核实了 1 项')
  expect(reply('复制节点并修改节点，断开连线', [event])).toBe('已完成。')
  expect(reply('删除节点', [event])).toContain('未收到')
  const repeat = [operations[0]]
  const same = receipt('canvas.edit', { operations: repeat, dryRun: false }, await editProjectCanvas(gateway, repeat, { dryRun: false }))
  expect(gateway.apply).toHaveBeenCalledOnce()
  expect(same.mutation).toEqual({ state: 'unchanged' })
  expect(same.references).toBeUndefined()
  expect(() => assertCanvasReplyDelivered('', [same])).not.toThrow()
  expect(reply('更新选中的节点', [same], ['n0'], '已更新节点。')).toContain('未修改画布')
})

it('retains full coverage of an all-updated batch above the diff sample limit', async () => {
  const gateway = board(25)
  const nodeIds = (await gateway.readDoc()).nodes.map(n => n.id)
  const operations = nodeIds.map(nodeId => ({ type: 'update', nodeId, title: '修改后' }))
  const event = receipt('canvas.edit', { operations }, await editProjectCanvas(gateway, operations, { dryRun: false }))
  expect(reply('修改选中的节点', [event], nodeIds)).toBe('已完成。')
})

it.each([
  ['canvas.deleteNodes', { nodeIds: ['a'] }, {}],
  ['canvas.deleteNodes', { nodeIds: ['a'] }, { deleted: ['b'] }],
  ['canvas.deleteNodes', { nodeIds: ['a'] }, { status: 'applied', performed: true, deleted: ['a'], verification: 'mismatch' }],
  ['canvas.deleteNodes', { nodeIds: ['a'], dryRun: true }, { status: 'preview', performed: false, ok: false }],
  ['canvas.edit', { operations: [{ type: 'update', nodeId: 'a' }] }, { results: [{ nodeId: 'b' }] }],
  ['canvas.edit', { operations: [{ type: 'update', nodeId: 'a' }] }, { results: [] }],
  ['canvas.edit', { operations: [{ type: 'update', nodeId: 'a' }], dryRun: false }, { results: [{ nodeId: 'a' }] }],
  ['canvas.setPrompt', { nodeId: 'a' }, {}],
  ['canvas.addNodes', { nodes: [{}] }, { ids: [] }],
  ['canvas.addNodes', { nodes: [{}, {}] }, { ids: ['a'] }],
  ['canvas.deleteSubprojects', { canvasIds: ['a'] }, { deleted: [] }],
] as const)('rejects incomplete or contradictory host results from %s', (method, params, result) => {
  const event = receipt(method, params, result)
  expect(event.status).toBe('error')
  expect(event.mutation).toBeUndefined()
  expect(event.references).toBeUndefined()
  expect(() => assertCanvasReplyDelivered('', [event])).toThrow('未完成')
})

it('does not reuse a different canvas, subproject deletion, cancelled step or duplicate count as proof', () => {
  const other = receipt('canvas.deleteNodes', { targetCanvasId: 'other', nodeIds: ['n0'] }, { deleted: ['n0'] })
  expect(reply('删除选中节点', [other], ['n0'])).toContain('选中节点对应')
  const prompt = receipt('canvas.setPrompt', { nodeId: 'n0' }, { changed: true, targetCanvasId: 'other' })
  expect(reply('修改选中节点', [prompt], ['n0'])).toContain('选中节点对应')
  const scene = receipt('canvas.deleteSubprojects', {}, { deleted: [{ id: 'scene' }], nodeCount: 7 })
  expect(reply('删除子项目', [scene])).toBe('已完成。')
  expect(reply('删除节点', [scene])).toContain('未收到')
  const cancelled = receipt('canvas.deleteNodes', { nodeIds: ['n1'] }, { cancelled: true }, 'cancel')
  expect(cancelled.status).toBe('cancelled')
  expect(reply('删除节点', [other, cancelled])).toContain('未确认完成')
  expect(() => assertCanvasReplyDelivered('', [other, cancelled])).toThrow('部分操作')
  const applied = receipt('canvas.deleteNodes', { nodeIds: ['n1'] }, { deleted: ['n1'] }, 'retry')
  expect(reply('删除节点', [other, cancelled, applied])).toBe('已完成。')
  const mutation = applied.mutation
  for (const changed of [{ status: 'error' }, { kind: 'notice' }, { toolName: 'oxlyc_read_canvas' },
    { mutation: { ...mutation, deleted: ['\u0000', ''] } }]) {
    expect(sanitizeCanvasChatActivities([{ ...applied, ...changed }])[0].mutation).toBeUndefined()
  }
})
