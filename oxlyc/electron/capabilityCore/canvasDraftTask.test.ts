import { describe, expect, it } from 'vitest'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { CANVAS_INTENT_METHOD, type CanvasEffect } from '../shared/canvasRequestIntent'
import {
  acceptCanvasIntentSteer, assertCanvasAssistantAction, beginCanvasAssistantTurn, observeCanvasAssistantCall,
  resolveCanvasRequest, scopedCanvasParams,
} from './canvasAssistantScope'

const original = '按场新建视频节点'
const refine = '微调切点，连上参考图并排版'
const command = original + '，' + refine
const scene = (name: string) => ({ request: { action: 'place', scene: name,
  drafts: [{ key: name, title: name + ' 镜头', prompt: '清晨' }] } })
const link = (target: string) => ({ connections: [{ source: 'ref', target }] })
const move = (nodeId: string) => ({ operations: [{ type: 'update', nodeId, position: { x: 100, y: 200 } }] })

function turn(message = command, agent = 'codex') {
  const scope = { projectId: 'P', canvasId: 'C', threadId: crypto.randomUUID(), agent }
  const log: CanvasChatActivity[] = []
  const close = beginCanvasAssistantTurn({ ...scope, message }, event => log.push(event))
  const params = (method: string, data: Record<string, unknown>) =>
    scopedCanvasParams(scope, method, { ...data, canvasIntentCheck: true })
  const review = (userQuote: string, effects: CanvasEffect[], nodeIds?: string[]) =>
    resolveCanvasRequest(params(CANVAS_INTENT_METHOD, { userQuote, effects, nodeIds, target: nodeIds ? '本轮镜头' : '全剧分场' }))
  const check = (method: string, data: Record<string, unknown>) => assertCanvasAssistantAction(params(method, data), method)
  const write = (method: string, data: Record<string, unknown>, receipt: unknown) => {
    const args = params(method, data)
    return observeCanvasAssistantCall(scope, method, args, async () => {
      assertCanvasAssistantAction(args, method)
      return receipt
    })
  }
  return { close, review, check, write, steer: acceptCanvasIntentSteer(scope), questions: () => log.filter(a => a.question) }
}

describe('one drafting task across canvas operations', () => {
  it.each(['codex', 'dopi', 'hermes', 'workbuddy'])('continues the original 57 scenes after temporary edits for %s', async agent => {
    const t = turn(command, agent)
    try {
      t.review(original, ['create'])
      for (let i = 1; i <= 57; i++) {
        const canvasId = '1-' + i, id = 'node-' + i
        await t.write('canvas.attachment', { attachmentId: 'script', offset: 0 }, { complete: true })
        await t.write('canvas.scene', scene(canvasId), { canvasId, changed: true, placed: [id], createdNodeIds: [id] })
        if (i === 2) t.review(refine, ['edit'], ['node-1', 'node-2'])
        t.check('canvas.setPrompt', { nodeId: id, targetCanvasId: canvasId, prompt: '微调' })
      }
      expect(t.questions()).toEqual([])
    } finally { t.close() }
  })

  it('does not reset loop protection or claim a previous draft when a scene was only reused', async () => {
    const t = turn()
    try {
      t.review(original, ['create'])
      const read = () => t.write('canvas.attachment', { attachmentId: 'script' }, { complete: true })
      for (let i = 0; i < 4; i++) {
        await read()
        await t.write('canvas.scene', scene('1-1'), { canvasId: 'C', changed: false, placed: ['old'], createdNodeIds: [] })
      }
      await expect(read()).rejects.toMatchObject({ reason: 'repeated_page' })
      expect(() => t.check('canvas.setPrompt', { nodeId: 'old' })).toThrow()
    } finally { t.close() }
  })

  it('allows one quote for draft creation, refinements, incoming references and layout', async () => {
    const t = turn()
    try {
      t.review(command, ['create'])
      await t.write('canvas.addNodes', { nodes: [{ kind: 'video' }] }, { ids: ['draft'] })
      t.review(command, ['edit'], ['draft'])
      t.check('canvas.setPrompt', { nodeId: 'draft' })
      t.check('canvas.connect', link('draft'))
      t.check('canvas.edit', move('draft'))
      t.check('canvas.addNodes', { nodes: [{ kind: 'video' }] })
      t.review(command, ['create'])
      t.check('canvas.scene', scene('1-3'))
      expect(t.questions()).toEqual([])
    } finally { t.close() }
  })

  it('can arrange and add references to an already reviewed edit target without extending it to a different target', () => {
    const t = turn('修改节点提示词，连上参考图并排版')
    try {
      t.review('修改节点提示词', ['edit'], ['selected'])
      t.check('canvas.connect', link('selected'))
      t.check('canvas.edit', move('selected'))
      t.review('修改节点提示词', ['layout'], ['selected'])
      t.check('canvas.setPrompt', { nodeId: 'selected' })
      expect(t.questions()).toEqual([])
      expect(() => t.check('canvas.connect', link('other'))).toThrow()
    } finally { t.close() }
  })

  it('resolves an omitted destination and confines a generic refinement to actual new drafts', async () => {
    const t = turn()
    try {
      t.review(command, ['create'])
      await t.write('canvas.scene', scene('1-2'), { canvasId: 'scene2', changed: true, placed: ['draft'], createdNodeIds: ['draft'] })
      t.check('canvas.setPrompt', { nodeId: 'draft', prompt: '修改切点' })
      expect(t.review(command, ['edit'])).toMatchObject({ nodeIds: ['draft'] })
      t.check('canvas.scene', scene('1-3'))
      expect(t.questions()).toEqual([])
      expect(() => t.check('canvas.setPrompt', { nodeId: 'unrelated' })).toThrow()
    } finally { t.close() }
  })

  it.each(['old', 'reused', 'not-on-this-canvas'])('protects %s while leaving new drafts writable', async id => {
    const message = '不要改动已有节点，给第3场新建视频节点'
    const t = turn(message)
    try {
      t.review(message, ['create', 'edit'])
      await t.write('canvas.scene', scene('1-3'), { canvasId: 'other', changed: true,
        placed: ['draft', 'reused', 'not-on-this-canvas'], createdNodeIds: ['draft', 'not-on-this-canvas'] })
      t.check('canvas.setPrompt', { nodeId: 'draft', targetCanvasId: 'other' })
      expect(() => t.check('canvas.setPrompt', { nodeId: id, targetCanvasId: id === 'not-on-this-canvas' ? 'C' : 'other' }))
        .toThrow(expect.objectContaining({ reason: 'action_not_requested' }))
      expect(() => t.check('canvas.edit', move('old'))).toThrow()
      expect(t.questions()).toEqual([])
    } finally { t.close() }
  })

  it.each(['generate', 'canvas.deleteNodes', 'canvas.installSkill'])('does not infer %s from ownership', async method => {
    const t = turn()
    try {
      t.review(original, ['create'])
      await t.write('canvas.addNodes', { nodes: [{ kind: 'video' }] }, { ids: ['draft'] })
      t.review(refine, ['edit'], ['draft'])
      expect(() => t.check(method, { nodeId: 'draft', nodeIds: ['draft'] })).toThrow(/本轮镜头/)
      expect(t.questions()).toHaveLength(1)
      expect(() => t.check('canvas.scene', scene('1-3'))).toThrow(expect.objectContaining({ reason: 'awaiting_user' }))
    } finally { t.close() }
  })

  it('never inherits stale creation permission after steering or cancellation', async () => {
    const t = turn()
    try {
      t.review(original, ['create'])
      await t.write('canvas.addNodes', { nodes: [{ kind: 'video' }] }, { ids: ['draft'] })
      t.steer('只修改现有节点')
      t.review('只修改现有节点', ['edit'], ['selected'])
      expect(() => t.check('canvas.scene', scene('1-3'))).toThrow()
    } finally { t.close() }
    expect(() => t.check('canvas.edit', move('draft'))).toThrow()
  })
})
