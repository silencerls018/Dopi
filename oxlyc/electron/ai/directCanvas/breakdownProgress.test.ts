import type { CoreMessage, ToolCallPart } from 'ai'
import { expect, it, vi } from 'vitest'
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool'
import { BreakdownProgress } from './breakdownProgress'
import { CanvasOperations } from './operations'

const taskId = 'a'.repeat(64)
const receipt = (completed: number) => ({
  taskId, completed, total: 57, revision: completed + 1, status: 'collecting',
  openAction: { type: 'openDramaAssets', projectId: 'p', taskId },
})
const submit = (n: number) => ({ action: 'submit', taskId, unitId: 'unit-' + n })

it('only grants headroom for confirmed sequential submissions, and stops a stalled task', () => {
  const progress = new BreakdownProgress()
  const record = (params: object, result: object, step = 23) => progress.observe({ ...params }, { ...result }, step, [])
  expect(record({ action: 'start' }, receipt(0), 0)).toBe(false)
  for (const fake of [{ revision: 1 }, { performed: false }, { total: 300 }, { recovery: {} }, { openAction: null }]) {
    expect(record(submit(1), { ...receipt(1), ...fake })).toBe(false)
  }
  expect(record(submit(2), receipt(2))).toBe(false)
  expect(record({ action: 'status', taskId }, receipt(1))).toBe(false)
  expect(progress.allowsStep(24, 24)).toBe(false)
  expect(record(submit(1), receipt(1))).toBe(true)
  expect(record(submit(1), receipt(1))).toBe(false)
  expect(progress.allowsStep(29, 24)).toBe(true)
  expect(progress.allowsStep(30, 24)).toBe(false)
  for (let n = 2; n <= 9; n++) expect(record(submit(n), receipt(n), n + 22)).toBe(true)
  expect(progress.allowsStep(56, 24)).toBe(false)
})

it('keeps other operations in history and rejects a mixed or unrelated extended batch before dispatch', async () => {
  const op = new CanvasOperations()
  const messages: CoreMessage[] = [{ role: 'user', content: '拆解全剧' }]
  const call = (id: string, params: object, name: string = DRAMA_ANALYSIS_TOOL): ToolCallPart => ({
    type: 'tool-call', toolCallId: id, toolName: 'oxlyc_canvas_run', args: { name, arguments: params },
  })
  let completed = 0
  const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify(receipt(completed)) }] }))
  const invoke = (step: number, ...calls: ToolCallPart[]) => op.handle(calls, messages,
    { callTool, listTools: async () => [] }, new AbortController().signal, false, step, step >= 24)
  await invoke(0, call('start', { action: 'start' }))
  completed++
  await invoke(1, call('one', submit(1)))
  await invoke(2, call('keep-this', {}, 'oxlyc_read_canvas'))
  completed++
  await invoke(3, call('two', submit(2)))
  completed++
  await invoke(4, call('three', submit(3)))
  expect(JSON.stringify(messages)).toContain('keep-this')
  expect(JSON.stringify(messages)).not.toContain('unit-2')
  const next = call('next', { action: 'next', taskId })
  await expect(invoke(24, next, call('extra', {}, 'oxlyc_generate'))).rejects.toThrow('上限')
  await expect(invoke(24, call('other', { action: 'next', taskId: 'b'.repeat(64) }))).rejects.toThrow('上限')
  await expect(invoke(24, call('publish', { action: 'publish', taskId }))).rejects.toThrow('上限')
  expect(callTool).toHaveBeenCalledTimes(5)
  await invoke(24, next)
  expect(callTool).toHaveBeenCalledTimes(6)
})
