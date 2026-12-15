import { describe, expect, it } from 'vitest'
import { canvasLayoutProtection, pendingCanvasLayoutNodeIds } from './canvasLayoutProtection'

describe('canvas layout protection', () => {
  it.each(['queued', 'running', 'recoverable'])('protects %s tasks, including old snapshots with no status', status => {
    expect(canvasLayoutProtection({ id: 'n', status })).toBe('active')
    expect(canvasLayoutProtection({ id: 'n', runs: [{ status }, { status: 'success' }] })).toBe('active')
    expect(canvasLayoutProtection({ id: 'n', status, locked: true })).toBe('locked')
  })

  it('does not freeze a finished delivery, a blank node or an obsolete run', () => {
    const delivered = { id: 'n', status: 'success', meta: { crewKey: 'crew', crewRunId: 'run', capabilityGenerationId: 'gen' } }
    expect(canvasLayoutProtection(delivered)).toBeUndefined()
    expect(canvasLayoutProtection({ id: 'blank', status: 'idle' })).toBeUndefined()
    expect(canvasLayoutProtection({ id: 'n', status: 'error', runs: [{ status: 'running' }] })).toBeUndefined()
    expect(canvasLayoutProtection({ id: 'n', runs: [{ status: 'cancelled' }, { status: 'recoverable' }] })).toBeUndefined()
    expect(canvasLayoutProtection({ id: 'n', runs: [null] })).toBeUndefined()
  })

  it('only counts live jobs for this project and canvas, independently of old results and other batches', () => {
    const owner = { projectId: 'p', canvasId: '1-1' }
    const entry = (batchId: string, nodeId: string, state: string) => ({ batchId, nodeId, state })
    const queue = {
      batches: {
        paused: { owner, paused: true }, submitted: { owner, cancelRequested: true },
        otherProject: { owner: { ...owner, projectId: 'q' } }, otherCanvas: { owner: { ...owner, canvasId: '1-2' } },
        unknown: {},
      },
      entries: [
        entry('paused', 'later', 'queued'), entry('submitted', 'live', 'running'),
        entry('paused', 'live', 'queued'), entry('submitted', 'later', 'error'),
        entry('submitted', 'cancelled', 'cancelled'), entry('submitted', 'done', 'success'),
        entry('otherProject', 'otherProject', 'running'), entry('otherCanvas', 'otherCanvas', 'queued'),
        entry('missing', 'missing', 'queued'), entry('unknown', 'noOwner', 'queued'),
      ],
    }
    const ids = pendingCanvasLayoutNodeIds(queue, owner)
    expect(ids).toEqual(new Set(['later', 'live']))
    expect(canvasLayoutProtection({ id: 'later', status: 'success' }, ids)).toBe('active')
    expect(canvasLayoutProtection({ id: 'live', locked: true }, ids)).toBe('locked')
    expect(canvasLayoutProtection({ id: 'cancelled', status: 'idle' }, ids)).toBeUndefined()
  })
})
