import { expect, it, vi } from 'vitest'
import { NATIVE_CANVAS_AGENTS } from '../shared/nativeCanvas'
import { readCanvasPromptEdit } from '../shared/canvasPromptEdit'
import { beginCanvasAssistantTurn, resolveCanvasRequest, scopedCanvasParams } from './canvasAssistantScope'
import type { CanvasSnapshot } from './canvasGraph'
import { checkPromptTiming } from './canvasPromptTiming'
import { dispatch } from './dispatcher'
import { canvasRejectionReceipt } from './mcpCanvasResults'

vi.mock('./canvasBlocking', () => ({ projectShotCue: () => '' }))

const request = '其他不要动，想在原有基础上再增加两个镜头：\n1. 插入一个特写。\n2. 延长最后的展示。\n整体时间可以加长，没关系，再加 10 秒进去。'
const edit = { nodeId: 'target', request }
const source = '本组20秒，4镜\nShot01｜0至4秒\nShot02｜4至8秒\nShot03｜8至12秒\nShot04｜12至20秒'
const wrong = '本组22秒，5镜\n' + source.split('\n').slice(1).join('\n') + '\nShot05｜20至22秒'
const correct = '本组30秒，6镜\nShot01｜0至3秒\nShot02｜3至6秒\nShot03｜6至8秒\nShot04｜8至15.5秒\nShot05｜15.5至25秒\nShot06｜25至30秒'

it('accepts only complete target and request pairs and never takes extra permissions from the renderer', () => {
  expect(readCanvasPromptEdit(undefined)).toBeUndefined()
  for (const bad of [null, [], { nodeId: 'x' }, { nodeId: '', request }, { ...edit, request: ' ' }])
    expect(() => readCanvasPromptEdit(bad)).toThrow('无法核对')
  expect(readCanvasPromptEdit({ ...edit, allowWrite: true })).toEqual(edit)
})

const direct = '请直接修改这个节点的提示词。' + request
const edits = [...NATIVE_CANVAS_AGENTS, 'hermes'].flatMap(agent => [
  { agent, step: 'followup', message: '你直接填里去行吗？', promptEdit: edit },
  { agent, step: 'direct', message: direct, promptEdit: { ...edit, request: direct } },
])
it.each(edits)('guards $agent $step single and batch writes against the original requirements', async ({ agent, message, promptEdit, step }) => {
  const scope = { projectId: 'fixture', canvasId: 'scene', threadId: agent }
  const release = beginCanvasAssistantTurn({ ...scope, agent, message, promptEdit })
  let scene: CanvasSnapshot = { capabilityCanvasId: 'scene', edges: [], nodes: ['target', 'other'].map(id =>
    ({ id, kind: 'video', prompt: source, title: id, position: { x: 0, y: 0 } })) }
  const apply = vi.fn(async (next: CanvasSnapshot) => { scene = next })
  const gateway = { readDoc: async () => scene, apply, confirmSpend: async () => null, confirmPlan: async () => true }
  const call = (method: string, params: Record<string, unknown>) => dispatch(method,
    scopedCanvasParams(scope, method, { ...params, canvasIntentCheck: true }), { makeGateway: () => gateway, runTask: vi.fn() })
  try {
    resolveCanvasRequest(scopedCanvasParams(scope, 'canvas.resolveRequest', { userQuote: message, effects: ['edit'], target: '更新提示词' }))
    const update = { type: 'update', nodeId: 'target', prompt: correct }
    await expect(call('canvas.setPrompt', { nodeId: 'other', prompt: correct })).rejects.toMatchObject({ reason: 'target_out_of_scope' })
    await expect(call('canvas.setPrompt', { ...update, targetCanvasId: 'elsewhere' })).rejects.toThrow('画布')
    await expect(call('canvas.edit', { operations: [update, { ...update, nodeId: 'other' }] })).rejects.toMatchObject({ reason: 'target_out_of_scope' })
    await expect(call('canvas.setPrompt', { ...update, title: '随手改名' })).rejects.toMatchObject({ reason: 'target_out_of_scope' })
    await expect(call('canvas.edit', { operations: [{ ...update, title: '随手改名' }] })).rejects.toMatchObject({ reason: 'target_out_of_scope' })
    await expect(call('canvas.setPrompt', { nodeId: 'target', prompt: source })).rejects.toMatchObject({ reason: 'prompt_timing_mismatch' })
    await expect(call('generate', { nodeId: 'target' })).rejects.toMatchObject({
      reason: step === 'direct' ? 'action_not_requested' : 'target_out_of_scope',
    })
    const refused = await call('canvas.setPrompt', { nodeId: 'target', prompt: wrong }).catch(canvasRejectionReceipt)
    expect(refused).toMatchObject({ status: 'blocked', performed: false, reason: 'prompt_timing_mismatch',
      message: expect.stringMatching(/30 秒.*22 秒.*6 镜.*5 镜/u) })
    await expect(call('canvas.edit', { operations: [{ ...update, prompt: wrong }] })).rejects.toThrow('30 秒')
    expect(apply).not.toHaveBeenCalled()
    await call('canvas.setPrompt', { nodeId: 'target', prompt: correct })
    await call('canvas.edit', { operations: [update] })
    expect(apply).toHaveBeenCalledTimes(2)
    expect(scene.nodes.map(n => n.prompt)).toEqual([correct, source])
  } finally { release() }
})

it('cannot promote a read-only prompt draft into a write by supplying a target', async () => {
  const scope = { projectId: 'fixture', canvasId: 'scene', threadId: 'draft' }
  const message = '修改视频节点的提示词，贴给我，不要写回。'
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', message, promptEdit: edit })
  const makeGateway = vi.fn()
  try {
    await expect(dispatch('canvas.setPrompt', scopedCanvasParams(scope, 'canvas.setPrompt', { nodeId: edit.nodeId, prompt: correct }),
      { makeGateway, runTask: vi.fn() })).rejects.toMatchObject({ reason: 'action_not_requested' })
    expect(makeGateway).not.toHaveBeenCalled()
  } finally { release() }
})

it('checks the shot rows as well as the summary, including fractional seconds and continuous timing', () => {
  expect(() => checkPromptTiming(request, source, correct)).not.toThrow()
  expect(() => checkPromptTiming(request, source, wrong.replace('22秒，5镜', '30秒，6镜'))).toThrow(/30 秒.*6 镜/u)
  expect(() => checkPromptTiming(request, source, correct.replace('6至8秒', '7至8秒'))).toThrow('逐镜时间')
  expect(() => checkPromptTiming('总长加十秒', '总长20秒', correct.replace('6至8秒', '7至8秒'))).toThrow('逐镜时间')
  expect(() => checkPromptTiming('总时长改为30秒', '', '总时长：28秒')).toThrow('30 秒')
  expect(() => checkPromptTiming('增加2个镜头', '20 秒 4 镜', '30 秒 5 镜')).toThrow('6 镜')
  expect(() => checkPromptTiming('延长十秒', 'Shot 1 | 0-20s', 'Shot 1 | 0-22s')).toThrow('30 秒')
  expect(() => checkPromptTiming('减少1个镜头，时长缩短2.5秒', '20秒4镜', '17.5秒3镜')).not.toThrow()
})

it.each(['不要增加两个镜头', '时长最多加十秒', '可以加10秒', '再加10秒左右', '第2镜加10秒', '加10秒特写', '加10秒对白',
  '给特写增加一个动作', '延长换装后的镜头', '停留时间延长10秒', '再加10秒的特写', '例如增加两个镜头'])(
  'does not force an unrelated or non-binding total for %s', text => {
    expect(() => checkPromptTiming(text, source, wrong)).not.toThrow()
  })
