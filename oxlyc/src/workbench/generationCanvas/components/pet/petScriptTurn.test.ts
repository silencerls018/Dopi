import { describe, expect, it } from 'vitest'
import { DRAMA_ANALYSIS_TOOL } from '../../../../../electron/shared/dramaAnalysisTool'
import type { WorkbenchAiMessage } from '../../../ai/workbenchAiTypes'
import { scriptTurn } from './petScriptTurn'
import { collectCards, emptyFlights } from './usePetScriptWork'
import { noDelivery, type ScriptDelivery } from './petScriptDelivery'

const task = 'd'.repeat(64)
const source = { projectId: 'p', canvasId: 'c', nodeId: 'script' }
const request: WorkbenchAiMessage = {
  role: 'user', id: 'u1', content: '读剧本',
  attachments: [{ id: 'file', kind: 'file', status: 'ready', url: 'oxlyc-local://asset/p/book.pdf', fileName: 'book.pdf',
    source, sizeBytes: 600, contentType: 'application/pdf' }],
}
const answer: WorkbenchAiMessage = { role: 'assistant', id: 'a1', content: '已交稿 2 / 2 段 ' + task,
  canvasActivity: [{ id: 'receipt', label: '分段', toolName: DRAMA_ANALYSIS_TOOL, status: 'done', dramaTaskId: task }] }

describe('the ribbon follows one real document in one project and scene', () => {
  it('ignores model text, cancelled receipts and unrelated turns', () => {
    for (const row of [{ ...answer, canvasActivity: undefined }, { ...answer, status: 'cancelled' as const }]) {
      const turn = scriptTurn([request, row], 0, 'p', 'c', true)
      expect(turn?.nodeId).toBe('script')
      expect(turn?.taskId).toBeUndefined()
    }
    expect(scriptTurn([request, answer], 0, 'another', 'c', true)).toBeUndefined()
    expect(scriptTurn([request, answer], 0, 'p', 'another', true)).toBeUndefined()
    expect(scriptTurn([request, answer, { role: 'user', id: 'u2', content: '试试别的' }], 2, 'p', 'c', true)).toBeUndefined()
  })
  it('links a continuation by a trusted task ID without borrowing the nearest different document', () => {
    const other = { ...request, id: 'other', attachments: request.attachments?.map(f => ({ ...f, source: { ...source, nodeId: 'wrong' } })) }
    const continuation: WorkbenchAiMessage = { role: 'user', id: 'u3', content: '继续' }
    expect(scriptTurn([request, answer, other, continuation, { ...answer, id: 'a3' }], 3, 'p', 'c', true))
      .toMatchObject({ taskId: task, nodeId: 'script', fresh: false })
    expect(scriptTurn([other, continuation, answer], 1, 'p', 'c', true)?.nodeId).toBeUndefined()
  })
})

describe('delivery animation is independent from saved progress', () => {
  const cards = Array.from({ length: 17 }, (_, i) => ({ id: 'key' + i, name: '钥匙' + i, count: 1, category: 'prop' as const }))
  const batch: ScriptDelivery = { ...noDelivery, runId: task, phase: 'review', cards, initialIds: ['key0'] }
  it('caps a burst, preserves every count and never throws the same item twice', () => {
    const first = collectCards(emptyFlights, { ...batch, cards: cards.slice(0, 8) }, false)
    const next = collectCards(first, batch, false)
    expect(next.queue.length).toBeLessThanOrEqual(4)
    expect(next.queue.reduce((amount, item) => amount + item.count, next.landed)).toBe(17)
    expect(collectCards(next, batch, false)).toBe(next)
    expect(collectCards(next, { ...batch, phase: 'published' }, false)).toBe(emptyFlights)
  })
  it('restores silently and never carries a flight to another run', () => {
    const first = collectCards(emptyFlights, batch, false)
    const restored = collectCards(first, { ...batch, runId: 'other' }, true)
    expect(restored.queue).toEqual([])
    expect(restored.landed).toBe(17)
    expect(collectCards(restored, batch, true).landed).toBe(17)
  })
})
