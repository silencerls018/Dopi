import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { clearHistory } from '../events/canvasUndoJournal'

const state = () => useGenerationCanvasStore.getState()
beforeEach(() => {
  state().restoreSnapshot({ nodes: [{ id: 'n', kind: 'video', title: 'Video', prompt: '', position: { x: 0, y: 0 }, status: 'queued' }], edges: [], groups: [] })
})
afterEach(() => { clearHistory() })

describe('generation progress persistence', () => {
  it('persists recovery checkpoints but not percentage/message ticks', () => {
    const run = state().appendNodeRun('n', { status: 'queued', taskId: 'task-1', taskKind: 'video' })
    state().setNodeProgress('n', { runId: run.id, taskId: 'task-1', taskKind: 'video', percent: 0 })
    const checkpoint = state().persistRevision
    const transient = state().transientProgressRevision
    for (let percent = 1; percent <= 100; percent++) {
      state().setNodeProgress('n', { runId: run.id, taskId: 'task-1', taskKind: 'video', percent, message: `Rendering ${percent}` })
    }
    expect(state().persistRevision).toBe(checkpoint)
    expect(state().transientProgressRevision).toBe(transient + 100)
    expect(state().nodes[0].progress?.percent).toBe(100)
    expect(state().nodes[0].runs?.[0]).toMatchObject({ taskId: 'task-1', status: 'running', progress: { percent: 100 } })

    state().setNodeProgress('n', { runId: run.id, taskId: 'task-2', taskKind: 'video', percent: 0 })
    expect(state().persistRevision).toBeGreaterThan(checkpoint)
    const taskCheckpoint = state().persistRevision
    state().setNodeStatus('n', 'success')
    expect(state().persistRevision).toBeGreaterThan(taskCheckpoint)
  })

  it('does not create a document edit when clearing transient progress', () => {
    state().setNodeProgress('n', { taskId: 'task', taskKind: 'video', percent: 50 })
    const checkpoint = state().persistRevision
    state().setNodeProgress('n', undefined)
    expect(state().persistRevision).toBe(checkpoint)
    expect(state().nodes[0].progress).toBeUndefined()
    const unchanged = state()
    state().setNodeProgress('missing', { percent: 80 })
    state().setNodeProgress('n', undefined)
    expect(state()).toBe(unchanged)
  })

  it('keeps user edits durable while progress continues', () => {
    state().setNodeProgress('n', { taskId: 'task', taskKind: 'video', percent: 1 })
    const checkpoint = state().persistRevision
    state().updateNode('n', { title: 'Edited during generation' })
    expect(state().persistRevision).toBeGreaterThan(checkpoint)
    const editRevision = state().persistRevision
    state().setNodeProgress('n', { taskId: 'task', taskKind: 'video', percent: 2 })
    expect(state().persistRevision).toBe(editRevision)
    expect(state().nodes[0].title).toBe('Edited during generation')
  })
})
