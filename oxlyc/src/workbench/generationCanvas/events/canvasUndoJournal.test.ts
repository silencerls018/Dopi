import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { applyProposalBatch } from '../agent/proposalTxn'
import { applyCanvasEvent, type CanvasProjection } from './canvasEventReducer'
import { setCanvasEventProjectIdProvider, setCanvasEventSinkForTests } from './canvasEventEmitter'
import { __getCanvasUndoJournalStatsForTests as stats, dropUndoBarriersAfter, getHistoryFlags, getUndoJournalPosition, pushUndoSnapshot } from './canvasUndoJournal'
import { withCanvasGestureContext } from './canvasGestureContext'

function projection(): CanvasProjection {
  const { nodes, edges, groups } = canvas.getState()
  return structuredClone({ nodes, edges, groups })
}

let audit: CanvasProjection
let auditEvents: number

beforeEach(() => {
  vi.useFakeTimers()
  setCanvasEventProjectIdProvider(() => null)
  canvas.getState().restoreSnapshot({
    nodes: [{ id: 'seed', kind: 'text', title: 'Seed', prompt: '', position: { x: 0, y: 0 } }],
    edges: [], groups: [], selectedNodeIds: [],
  })
  audit = projection()
  auditEvents = 0
  // Fold the durable event stream without retaining it in this memory regression test.
  setCanvasEventSinkForTests((events) => {
    auditEvents += events.length
    audit = events.reduce(applyCanvasEvent, audit)
  })
})

afterEach(async () => {
  await vi.runAllTimersAsync()
  setCanvasEventSinkForTests(null)
  vi.useRealTimers()
})

function move(x: number): void {
  canvas.getState().captureHistory()
  canvas.getState().moveNode('seed', { x, y: 0 })
}

function x(): number { return canvas.getState().nodes.find((node) => node.id === 'seed')!.position.x }

describe('bounded canvas undo navigation', () => {
  it('retains one event through 1000 undo/redo cycles while auditing every navigation', () => {
    move(1)
    const retained = stats()
    for (let index = 0; index < 1000; index += 1) {
      canvas.getState().undo()
      expect(x()).toBe(0)
      expect(audit).toEqual(projection())
      canvas.getState().redo()
      expect(x()).toBe(1)
      expect(audit).toEqual(projection())
    }
    expect(stats()).toEqual(retained)
    expect(stats().events).toBe(1)
    expect(auditEvents).toBe(2001)
    expect(getUndoJournalPosition()).toBe(2001)
  })

  it('releases abandoned redo branches through 1000 replacement edits', () => {
    move(1)
    move(2)
    move(3)
    for (let index = 0; index < 1000; index += 1) {
      canvas.getState().undo()
      expect(x()).toBe(2)
      move(index + 4)
      expect(getHistoryFlags()).toEqual({ canUndo: true, canRedo: false })
      canvas.getState().redo()
      expect(x()).toBe(index + 4)
      expect(audit).toEqual(projection())
    }
    expect(stats()).toEqual({ events: 3, checkpoints: 1, undo: 3, redo: 0 })
    canvas.getState().undo()
    canvas.getState().undo()
    expect(x()).toBe(1)
    canvas.getState().redo()
    expect(x()).toBe(2)
  })

  it('keeps exactly 80 undo steps after prefix compaction and can redo all of them', () => {
    for (let index = 1; index <= 120; index += 1) move(index)
    expect(stats()).toEqual({ events: 80, checkpoints: 1, undo: 80, redo: 0 })
    for (let index = 119; index >= 40; index -= 1) {
      canvas.getState().undo()
      expect(x()).toBe(index)
    }
    expect(getHistoryFlags().canUndo).toBe(false)
    canvas.getState().undo()
    expect(x()).toBe(40)
    for (let index = 41; index <= 120; index += 1) {
      canvas.getState().redo()
      expect(x()).toBe(index)
    }
    expect(stats()).toEqual({ events: 80, checkpoints: 1, undo: 80, redo: 0 })
    expect(audit).toEqual(projection())
  })

  it('preserves runtime changes on a side branch when redo and undo revisit it', () => {
    move(1)
    move(2)
    canvas.getState().undo()
    canvas.getState().setNodeStatus('seed', 'success')
    const sideBranch = projection()
    canvas.getState().redo()
    expect(x()).toBe(2)
    canvas.getState().undo()
    expect(projection()).toEqual(sideBranch)
    move(3)
    expect(getHistoryFlags().canRedo).toBe(false)
    for (let index = 4; index <= 100; index += 1) move(index)
    for (let index = 99; index >= 20; index -= 1) {
      canvas.getState().undo()
      expect(x()).toBe(index)
      expect(canvas.getState().nodes[0].status).toBe('success')
    }
    expect(audit).toEqual(projection())
    expect(stats().events).toBeLessThanOrEqual(80)
  })

  it('keeps proposal abort anchors valid after navigation and 80-step compaction', async () => {
    move(1)
    for (let index = 0; index < 20; index += 1) {
      canvas.getState().undo()
      canvas.getState().redo()
    }
    for (let index = 2; index <= 120; index += 1) move(index)
    const before = projection()
    const start = getUndoJournalPosition()
    const outcome = await applyProposalBatch([
      { toolCallId: 'create', toolName: 'create_canvas_nodes', effectiveArgs: {
        summary: 'Atomic proposal', nodes: [{ clientId: 'temporary', kind: 'text', title: 'Temporary', prompt: 'temporary' }],
      } },
      { toolCallId: 'fail', toolName: 'set_node_prompt', effectiveArgs: { nodeId: 'missing-node', prompt: 'fail' } },
    ])
    expect(outcome.status).toBe('aborted')
    expect(getUndoJournalPosition()).toBeGreaterThan(start)
    expect(projection()).toEqual(before)
    expect(audit).toEqual(before)
    // The aborted proposal must not leave a no-op/half-applied undo stop.
    canvas.getState().undo()
    expect(x()).toBe(119)
    expect(canvas.getState().nodes).toHaveLength(1)
    canvas.getState().redo()
    expect(projection()).toEqual(before)
    expect(audit).toEqual(before)
  })

  it('reclaims 1000 failed proposals without discarding compensation or the durable audit', async () => {
    move(1)
    const before = projection()
    for (let index = 0; index < 1000; index += 1) {
      const outcome = await applyProposalBatch([
        { toolCallId: 'create', toolName: 'create_canvas_nodes', effectiveArgs: {
          summary: 'Failed proposal', nodes: [{ clientId: 'temporary-loop', kind: 'text', title: 'Temporary', prompt: 'temporary' }],
        } },
        { toolCallId: 'fail', toolName: 'set_node_prompt', effectiveArgs: { nodeId: 'missing-node', prompt: 'fail' } },
      ])
      expect(outcome.status).toBe('aborted')
      expect(projection()).toEqual(before)
      expect(audit).toEqual(before)
      expect(stats()).toEqual({ events: 1, checkpoints: 2, undo: 1, redo: 0 })
    }
    // The temporary create, compensation delete and abort receipt all survive auditing.
    expect(auditEvents).toBe(3001)
    canvas.getState().undo()
    expect(x()).toBe(0)
    canvas.getState().redo()
    expect(projection()).toEqual(before)
    expect(audit).toEqual(before)
  })

  it('checkpoints the actual compensation result instead of reverting concurrent changes', () => {
    move(1)
    const start = getUndoJournalPosition()
    pushUndoSnapshot()
    withCanvasGestureContext({ source: 'agent', txnId: 'failed', suppressUndoBarriers: true }, () => {
      const temporary = canvas.getState().addNode({ kind: 'text', title: 'Temporary', prompt: '' })
      canvas.getState().setNodeStatus('seed', 'success')
      canvas.getState().deleteNode(temporary.id)
    })
    const compensated = projection()
    dropUndoBarriersAfter(start)
    expect(compensated.nodes).toHaveLength(1)
    expect(compensated.nodes[0].status).toBe('success')
    canvas.getState().undo()
    expect(x()).toBe(0)
    canvas.getState().redo()
    expect(projection()).toEqual(compensated)
    expect(audit).toEqual(compensated)
  })
})
