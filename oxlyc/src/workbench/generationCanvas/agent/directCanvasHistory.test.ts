import { expect, it } from 'vitest'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { directCanvasHistory } from './directCanvasHistory'
import { normalizeCanvasAssistantPreferences } from './canvasAssistantPreferences'
import { directCanvasSelection } from '../components/useHermesCanvasModel'

const api = { vendorKey: 'text', modelKey: 'one' }
const other = { vendorKey: 'codex-agent', modelKey: 'other' }

it('keeps direct mode separate from Hermes and excludes legacy desktop account bridges', () => {
  const choices = [api, other].map(item => ({ ...item, label: item.modelKey, available: true }))
  const data = { choices, selected: api, effective: api }
  const saved = normalizeCanvasAssistantPreferences({ mode: 'direct', agent: 'codex', directModel: { ...api, apiKey: 'unused' }, hermesModel: other })
  expect(saved.mode).toBe('direct')
  expect(saved.directModel).toEqual(api)
  expect(saved.hermesModel).toEqual(other)
  expect(directCanvasSelection(data).choices).toEqual([choices[0]])
  expect(directCanvasSelection(data, other).effective).toBeNull()
  expect(directCanvasSelection(data, { ...api, modelKey: 'deleted' }).effective).toBeNull()
  expect(directCanvasSelection(data, api).effective).toEqual(api)
})

const pair: WorkbenchAiMessage[] = [
  { id:'u', role: 'user', content: '正文', canvasRequest: { canvasId: 'one' }, createdAt: 1 },
  { id:'a', role: 'assistant', content: '完成', status: 'done', createdAt: 2 },
]
it('sends only completed, visible exchanges with no tool, independent or other-canvas contents', () => {
  const expected = [{ role: 'user', content: '正文' }, { role: 'assistant', content: '完成' }]
  for (const canvasRequest of [{canvasId:'two'}, {canvasId:'one', independent:true}, {canvasId:'one',operationCanvasId:'other'}]) {
    const messages = [...pair, { ...pair[0], canvasRequest }, pair[1], ...pair, pair[0], { ...pair[1], status: 'cancelled' as const }]
    expect(directCanvasHistory(messages, 'one')).toEqual(expected)
  }
  expect(directCanvasHistory([...pair, { ...pair[0], role: 'tool' }], 'one')).toEqual(expected)
  // The host keeps at most 30 messages including today's request. Do not start on an orphan reply.
  expect(directCanvasHistory(Array(40).fill(pair).flat(), 'one')).toHaveLength(28)
  const long = directCanvasHistory([pair[0], { ...pair[1], content: '首' + 'a'.repeat(32000) + '尾' }], 'one')
  expect(long[1].content).toMatch(/^首.*中间省略.*尾$/u)
  expect(long[1].content.length + long[0].content.length).toBeLessThanOrEqual(32_000)
})
