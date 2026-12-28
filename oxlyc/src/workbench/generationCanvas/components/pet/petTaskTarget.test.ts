import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeRunRecord } from '../../model/generationCanvasTypes'
import { petTaskShortcut, stillOnTask } from './petTaskTarget'

function fixture(id: string, status: GenerationNodeRunRecord['status'], time: number): GenerationCanvasNode {
  const run: GenerationNodeRunRecord = { id: id + '-run', status, startedAt: time, updatedAt: time }
  const result = { type: 'image' as const, id: id + '-out', url: 'test.webp', createdAt: time }
  if (status === 'success') run.resultId = result.id
  return { id, kind: 'image', title: id, position: { x: 0, y: 0 }, result, runs: [run], status: status === 'cancelled' ? 'idle' : status }
}

describe('Ranran task shortcut', () => {
  it('prioritizes live work, then the latest delivery or problem, independent of polling order', () => {
    const old = fixture('old', 'running', 1)
    old.runs![0].updatedAt = 99
    const recent = fixture('recent', 'running', 2)
    const queued = fixture('queue', 'queued', 5)
    const failed = fixture('bad', 'error', 6)
    const result = fixture('output', 'success', 7)
    const recover = fixture('recover', 'recoverable', 8)
    expect(petTaskShortcut([failed, recent, queued, old, result, recover])?.nodeId).toBe('recent')
    expect(petTaskShortcut([failed, queued, result])?.state).toBe('queued')
    expect(petTaskShortcut([old, recent])?.nodeId).toBe('recent')
    expect(petTaskShortcut([failed, result])?.state).toBe('success')
    expect(petTaskShortcut([result, recover])?.state).toBe('recoverable')
    failed.runs![0].completedAt = 10
    expect(petTaskShortcut([result, failed])?.state).toBe('error')
  })

  it('never reports imports, older versions, empty output or stale progress as completed work', () => {
    const node = fixture('a', 'success', 10)
    const running = fixture('r', 'running', 11)
    expect(petTaskShortcut([
      { ...node, runs: [] }, { ...node, result: undefined },
      { ...node, result: { ...node.result!, id: 'another' } },
      { ...node, result: { ...node.result!, url: undefined } },
      fixture('cancel', 'cancelled', 42), { ...node, status: 'running' },
      { ...running, progress: { runId: 'stale', updatedAt: 11 } },
    ])).toBeUndefined()
    node.result!.downloadStatus = 'failed'
    expect(petTaskShortcut([node])?.state).toBe('download')
    node.result!.taskId = 'historical'
    node.runs![0].taskId = 'new'
    expect(petTaskShortcut([node])).toBeUndefined()
  })

  it('never redirects a stale click to a different node, rerun or replaced output', () => {
    const node = fixture('a', 'success', 10)
    const shown = petTaskShortcut([node])!
    expect(stillOnTask([node], shown)).toBe(true)
    expect(stillOnTask([fixture('b', 'success', 11)], shown)).toBe(false)
    expect(stillOnTask([], shown)).toBe(false)
    expect(stillOnTask([fixture('a', 'error', 13)], shown)).toBe(false)
    expect(stillOnTask([{ ...node, runs: [{ ...node.runs![0], id: 'rerun' }] }], shown)).toBe(false)
    node.result!.id = node.runs![0].resultId = 'replacement'
    expect(stillOnTask([node], shown)).toBe(false)
  })
})
