import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeStoreSnapshot } from '../../store/canvasSnapshotNormalizer'
import { cthinkProgress, pollCThinkRun, readCThinkRun, type CThinkRun } from './cthinkRun'

const ticket: CThinkRun = {
  runId: 'oxlyc-src-123', projectId: 'project', presetName: 'demo', modelLabel: 'Demo', engineType: 'image',
}
const node = { id: 'src', kind: 'cthink' as const, meta: { cthinkRun: ticket } }
const disconnected = new Error("Error invoking remote method 'oxlyc:simpai:poll': Error: [CTHINK_UNREACHABLE] timeout")

afterEach(() => { vi.useRealTimers() })

describe('C-Think recovery', () => {
  it('restores the job after a restart without exposing a generic provider task ID', () => {
    const snapshot = normalizeStoreSnapshot(JSON.parse(JSON.stringify({ nodes: [{
      ...node, status: 'running', progress: { phase: 'simpai', percent: 2 },
    }] })))
    const [saved] = snapshot.nodes
    expect(saved.status).toBe('idle')
    expect(saved.progress).toBeUndefined()
    expect(readCThinkRun(saved, ticket.projectId)).toEqual(ticket)
  })

  it('rejects unrelated projects, copied nodes, old projects without a ticket and malformed IDs', () => {
    expect(readCThinkRun(node, 'other-project')).toBeNull()
    expect(readCThinkRun({ ...node, id: 'src-1' })).toBeNull()
    expect(readCThinkRun({ ...node, kind: 'image' })).toBeNull()
    expect(readCThinkRun({ ...node, meta: {} })).toBeNull()
    expect(readCThinkRun({ ...node, meta: { cthinkRun: { ...ticket, runId: 'oxlyc-src-other-123' } } })).toBeNull()
  })

  it('converts fractional and legacy percentages without claiming completion before the file exists', () => {
    expect(cthinkProgress(0.02, false)).toBe(2)
    expect(cthinkProgress(0.74, false)).toBe(74)
    expect(cthinkProgress(74, false)).toBe(74)
    expect(cthinkProgress(1, false)).toBe(99)
    expect(cthinkProgress(1, true)).toBe(100)
    expect(cthinkProgress(undefined, false)).toBe(0)
  })

  it('only retries status checks, with bounded backoff on the same ID', async () => {
    vi.useFakeTimers()
    const poll = vi.fn().mockRejectedValue(disconnected)
    const notice = vi.fn()
    const checking = expect(pollCThinkRun({ poll }, ticket, () => true, notice)).rejects.toThrow('timeout')
    await vi.advanceTimersByTimeAsync(1199)
    expect(poll).toHaveBeenCalledTimes(1)
    await vi.runAllTimersAsync()
    await checking
    expect(poll.mock.calls).toEqual(Array(5).fill([{ run_id: ticket.runId }]))
    expect(notice).toHaveBeenCalledOnce()
  })

  it('does not keep polling after switching project, including while waiting to retry', async () => {
    vi.useFakeTimers()
    const poll = vi.fn().mockRejectedValue(disconnected)
    let active = true
    const result = pollCThinkRun({ poll }, ticket, () => active, () => { active = false })
    await vi.runAllTimersAsync()
    expect(await result).toBeNull()
    expect(poll).toHaveBeenCalledOnce()
  })

  it('discards a response received after the studio was disposed', async () => {
    let active = true
    const poll = vi.fn().mockResolvedValue({ state: 'finished' })
    const result = pollCThinkRun({ poll }, ticket, () => active, vi.fn())
    active = false
    expect(await result).toBeNull()
  })

  it.each([
    [{ run_id: 'another', state: 'finished' }, 'different run ID'],
    [{ ok: false, error: 'Unknown task' }, 'Unknown task'],
    [{ ok: true }, 'no task state'],
  ] as const)('rejects invalid or unrelated responses without retrying: %j', async (response, reason) => {
    const poll = vi.fn().mockResolvedValue(response)
    await expect(pollCThinkRun({ poll }, ticket, () => true, vi.fn())).rejects.toThrow(reason)
    expect(poll).toHaveBeenCalledOnce()
  })
})
