import type { CoreMessage, ToolCallPart } from 'ai'
import { expect, it, vi } from 'vitest'
import { SCENE_CANVAS_TOOL } from '../../shared/sceneCanvasTool'
import type { ScriptRouting } from '../../shared/scriptRouting'
import { SceneDraftProgress } from './sceneDraftProgress'
import { CanvasOperations } from './operations'

const route: ScriptRouting = { kind: 'video', targets: [
  { code: '1-1', id: 'canvas-1' }, { code: '1-2', id: 'canvas-2' },
] }
const place = { action: 'place', scene: '1-1', drafts: [{ key: 'first', title: '片头', prompt: '雨夜' }] }
const receipt = { changed: true, created: false, canvasId: 'canvas-1', scene: '1-1', placed: ['n'], createdNodeIds: ['n'] }

it('earns time once per real destination and never for moved, replayed, or unverified drafts', () => {
  const progress = new SceneDraftProgress(route)
  for (const change of [{ changed: false }, { performed: false }, { error: 'failed' }, { placed: [] },
    { status: 'blocked' }, { verification: 'mismatch' },
    { createdNodeIds: [] }, { createdNodeIds: ['other'] }, { canvasId: 'canvas-2' }]) {
    expect(progress.observe(place, { ...receipt, ...change }, 23)).toBe(false)
  }
  for (const change of [{ action: 'list' }, { nodeIds: ['n'] }, { drafts: [] }, { scene: '2-1' }]) {
    expect(progress.observe({ ...place, ...change }, receipt, 23)).toBe(false)
  }
  expect(progress.allowsStep(24, 24)).toBe(false)
  expect(progress.observe(place, receipt, 23)).toBe(true)
  expect(progress.isRelated('oxlyc_connect_nodes', { connections: [{ source: 'asset', target: 'n' }] })).toBe(true)
  expect(progress.isRelated('oxlyc_connect_nodes', { connections: [{ source: 'n', target: 'old' }] })).toBe(false)
  expect(progress.isRelated('oxlyc_edit_canvas', { operations: [{ type: 'layout', nodeIds: ['n'] }] })).toBe(true)
  expect(progress.isRelated('oxlyc_edit_canvas', { operations: [{ type: 'layout', nodeIds: ['n', 'old'] }] })).toBe(false)
  expect(progress.observe({ ...place, scene: 'canvas-1' }, receipt, 28)).toBe(false)
  expect(progress.allowsStep(47, 24)).toBe(true)
  expect(progress.allowsStep(48, 24)).toBe(false)
  // No assigned boards. The agent may continue on existing boards but cannot
  // give itself unlimited extra operations by inventing new canvases.
  const unreserved = new SceneDraftProgress()
  expect(unreserved.observe(place, { ...receipt, created: true }, 0)).toBe(false)
  expect(unreserved.observe(place, receipt, 1)).toBe(true)
})

it('never uses extended scene work for another target, payment, deletion, or replay', async () => {
  const operations = new CanvasOperations(false, route)
  const messages: CoreMessage[] = [{ role: 'user', content: '按场建草稿' }]
  const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify(receipt) }] }))
  const invoke = (step: number, ...calls: ToolCallPart[]) => operations.handle(calls, messages,
    { callTool, listTools: async () => [] }, new AbortController().signal, false, step, step >= 24)
  const call = (name: string, args: object = {}): ToolCallPart => ({
    type: 'tool-call', toolName: 'oxlyc_canvas_run', toolCallId: name, args: { name, arguments: args },
  })
  await invoke(23, call(SCENE_CANVAS_TOOL, place))
  const read = call('oxlyc_read_canvas', { nodeId: 'n' })
  for (const other of [call('oxlyc_generate'), call('oxlyc_delete_nodes'), call(SCENE_CANVAS_TOOL, { ...place, scene: '1-3' }),
    call('oxlyc_set_node_prompt', { nodeId: 'other' }), call('oxlyc_set_node_prompt', { targetCanvasId: 'canvas-2', nodeId: 'n' })]) {
    await expect(invoke(24, read, other)).rejects.toThrow('上限')
  }
  await expect(invoke(24, call(SCENE_CANVAS_TOOL, place))).rejects.toThrow('重复提交')
  expect(callTool).toHaveBeenCalledOnce()
  await invoke(24, read)
  await invoke(25, call('oxlyc_set_node_prompt', { nodeId: 'n', targetCanvasId: 'canvas-1' }))
  expect(callTool).toHaveBeenCalledTimes(3)
})
