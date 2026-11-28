import { describe, expect, it, vi } from 'vitest'
import { CrewDeliveryDeferred, resumeCrewDeliveryWhenReady } from './crewDeliveryResume'
import type { ProjectGateway } from './gateway'

const snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityProjectId: 'project', capabilityCanvasId: 'canvas' }

describe('renderer-only crew recovery readiness', () => {
  it('bounds unavailable renderer probes without entering delivery or touching its retry budget', async () => {
    const request = vi.fn().mockRejectedValue(new Error('window unavailable'))
    const resume = vi.fn()
    await resumeCrewDeliveryWhenReady('project', () => true, request, resume, { readinessAttempts: 3, pollMs: 0 })
    expect(request).toHaveBeenCalledTimes(3)
    expect(request.mock.calls.every(([op, payload, timeout]) => op === 'canvas.read-doc' && payload.requireReady === true && timeout === 500)).toBe(true)
    expect(resume).not.toHaveBeenCalled()
  })

  it.each([
    { ...snapshot, capabilityProjectId: undefined },
    { ...snapshot, capabilityProjectId: 'other' },
    { ...snapshot, capabilityCanvasId: '' },
  ])('rejects an unbound or different project snapshot before scanning saved deliveries: %j', async raw => {
    const resume = vi.fn()
    await resumeCrewDeliveryWhenReady('project', () => true, vi.fn().mockResolvedValue(raw), resume, { readinessAttempts: 1 })
    expect(resume).not.toHaveBeenCalled()
  })

  it('waits through hydration, then uses guarded renderer reads and writes with free plan approval', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('CREW_CANVAS_NOT_READY')).mockResolvedValue(snapshot)
    const resume = vi.fn(async (_id: string, gateway: ProjectGateway) => {
      const current = await gateway.readDoc()
      expect(await gateway.confirmPlan({ projectId: 'project', nodeCount: 2, titles: [] })).toBe(true)
      await gateway.apply(current, current)
      expect(await gateway.confirmSpend({ projectId: 'project', nodeId: 'node', intent: '', vendor: '', modelKey: '', prompt: '' })).toBeNull()
    })
    await resumeCrewDeliveryWhenReady('project', () => true, request, resume, { readinessAttempts: 2, pollMs: 0 })
    expect(resume).toHaveBeenCalledOnce()
    expect(request.mock.calls.map(([op]) => op)).toEqual(['canvas.read-doc', 'canvas.read-doc', 'canvas.read-doc', 'canvas.apply'])
    expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ projectId: 'project', requireReady: true, expected: { capabilityCanvasId: 'canvas' } })
  })

  it('cancels an old opening even when the same project is reopened before its pending read replies', async () => {
    let opening = 1
    const request = vi.fn(async () => { opening = 3; return snapshot })
    const resume = vi.fn()
    await resumeCrewDeliveryWhenReady('project', () => opening === 1, request, resume)
    expect(resume).not.toHaveBeenCalled()
  })

  it('defers when readiness disappears but preserves ordinary apply failures for idempotent retry', async () => {
    const request = vi.fn().mockResolvedValue(snapshot)
    let current = true
    await resumeCrewDeliveryWhenReady('project', () => current, request, async (_id, gateway) => {
      request.mockRejectedValueOnce(new Error('CREW_CANVAS_NOT_READY'))
      await expect(gateway.apply(snapshot)).rejects.toBeInstanceOf(CrewDeliveryDeferred)
      request.mockRejectedValueOnce(new Error('reply lost'))
      await expect(gateway.apply(snapshot)).rejects.toThrow('reply lost')
      current = false
      await expect(gateway.readDoc()).rejects.toBeInstanceOf(CrewDeliveryDeferred)
      await expect(gateway.apply(snapshot)).rejects.toBeInstanceOf(CrewDeliveryDeferred)
    })
    expect(request).toHaveBeenCalledTimes(3)
  })
})
