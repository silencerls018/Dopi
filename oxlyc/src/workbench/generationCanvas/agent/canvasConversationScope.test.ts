import { expect, it } from 'vitest'
import { canvasRequestTarget, sanitizeCanvasQueue } from '../../../../electron/shared/canvasAssistantQueue'
import { conversationScope, missingPrevious, mixedTargets, previousOperation } from './canvasConversationScope'

const text = '把之前画布上的角色节点提示词改成蓝色'
const input = { text, canvasId: 'now', previousCanvasId: 'earlier', history: [], hasSelection: true }

it.each([text, '请查看上一张画布的节点', '把前一个画布的节点改成暖光', '只改之前的画布，不要改当前画布',
  '修改刚才打开的那个画布上的红裙提示词', '上一张画布里有哪些角色？', 'edit the prompt on the previous canvas'])(
  'binds a request for the prior canvas without moving the current selection: %s', text => {
    expect(conversationScope({ ...input, text })).toEqual({ operationCanvasId: 'earlier' })
  })

it.each(['不要改上一张画布，整理当前画布', '我在上一个画布发过这段话', '复述“把上一张画布的节点删除”',
  '请帮我改提示词，原文：主角正在查看上一张画布', '这是一项独立任务，解释上一张画布是什么', '整理画布'])(
  'does not grant a previous destination to a mention or a quotation: %s', text => {
    expect(previousOperation(text)).toBe(false)
  })

it('explains a missing or ambiguous target and does not acquire a new target on retry', () => {
  expect(conversationScope({ ...input, previousCanvasId: null })).toEqual({ notice: missingPrevious })
  expect(conversationScope({ ...input, text: '把之前画布的节点放到当前画布' })).toEqual({ notice: mixedTargets })
  expect(conversationScope({ ...input, saved: true })).toEqual({ notice: missingPrevious })
  expect(conversationScope({ ...input, saved: true, operationCanvasId: 'original' })).toEqual({ operationCanvasId: 'original' })
})

it('keeps the target on queued and saved requests while independent tasks drop the binding', () => {
  const request = { canvasId: 'now', operationCanvasId: 'earlier' }
  expect(canvasRequestTarget({ role: 'user', canvasRequest: { ...request, pinnedNodeId: 'stale' } }).canvasRequest).toEqual(request)
  const queued = { id: 'r', state: 'queued', createdAt: 100, text, ...request }
  expect(sanitizeCanvasQueue([queued], true)[0]).toMatchObject(request)
  expect(sanitizeCanvasQueue([{ ...queued, independent: true }], true)[0]).not.toHaveProperty('operationCanvasId')
  expect(conversationScope({ ...input, text: '这是一个独立任务，请解释光线' }).independent).toBeTruthy()
})
