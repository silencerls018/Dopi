import { beforeEach, describe, expect, it } from 'vitest'
import { createProjectSaveStatusTracker, initializeProjectSaveStatus, savedTimeLabel, useProjectSaveStatus } from './projectSaveStatus'

beforeEach(() => { initializeProjectSaveStatus('test', 1000, true) })
describe('project save receipts', () => {
  it('does not clear a pending change or failure on same-project subscription rebind', () => {
    const tracker = createProjectSaveStatusTracker('test', 1000)
    tracker.changed()
    tracker.begin(tracker.revision()).failed(new Error('disk full'))
    createProjectSaveStatusTracker('test', 9000)
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'error', lastSavedAt: 1000 })
  })
  it('rejects receipts from a superseded write or a previous opening of the same project', () => {
    const tracker = createProjectSaveStatusTracker('test')
    const first = tracker.begin(tracker.revision())
    const second = tracker.begin(tracker.revision())
    second.failed(new Error('permission denied'))
    first.saved(2000)
    expect(useProjectSaveStatus.getState().phase).toBe('error')
    initializeProjectSaveStatus('test', 3000, true)
    second.saved(4000)
    expect(useProjectSaveStatus.getState().lastSavedAt).toBe(3000)
  })
  it('does not invent a successful timestamp for a project without a receipt', () => {
    initializeProjectSaveStatus('new', undefined, true)
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'waiting', lastSavedAt: null })
  })
})
describe('relative saved time', () => {
  it.each([
    [-5000, 'justNow', undefined], [0, 'justNow', undefined], [4999, 'justNow', undefined],
    [5000, 'seconds', 5], [59999, 'seconds', 59], [60000, 'minutes', 1],
    [3599999, 'minutes', 59], [3600000, 'hours', 1], [86400000, 'days', 1],
  ])('formats elapsed %i ms', (elapsed, key, count) => {
    expect(savedTimeLabel(10000, 10000 + elapsed)).toEqual(count === undefined ? { key } : { key, count })
  })
})
