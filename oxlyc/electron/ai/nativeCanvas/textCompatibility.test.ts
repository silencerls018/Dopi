import { describe, expect, it, vi } from 'vitest'
import { createTextCompatibilityController } from './textCompatibility'

describe('Hermes compatibility transitions', () => {
  it('serializes concurrent toggles and closes listeners only after persisting disable', async () => {
    let enabled = false, finish!: () => void
    const events: string[] = []
    const notify = vi.fn()
    const controller = createTextCompatibilityController({ read: () => ({ enabled }),
      write: value => { enabled = value; events.push(`write:${value}`); return { enabled } },
      start: async () => { events.push(`start:${enabled}`); await new Promise<void>(resolve => { finish = resolve }); return [] },
      stop: async () => { events.push(`stop:${enabled}`) }, notify })
    const on = controller.set(true), off = controller.set(false)
    await vi.waitFor(() => expect(events).toEqual(['write:true', 'start:true']))
    finish()
    await expect(on).resolves.toEqual({ enabled: true })
    await expect(off).resolves.toEqual({ enabled: false })
    expect(events).toEqual(['write:true', 'start:true', 'write:false', 'stop:false'])
    expect(notify).toHaveBeenLastCalledWith({ enabled: false })
  })
  it('reports per-client recovery warnings without falsely reverting the saved switch', async () => {
    const controller = createTextCompatibilityController({ write: enabled => ({ enabled }), start: async () => ['Qoder 尚未登录'], notify: vi.fn() })
    await expect(controller.set(true)).resolves.toEqual({ enabled: true, warnings: ['Qoder 尚未登录'] })
  })
  it('refuses malformed toggles before persistence or any lifecycle call', async () => {
    const write = vi.fn(), start = vi.fn(), stop = vi.fn()
    const controller = createTextCompatibilityController({ write, start, stop })
    await expect(controller.set('true')).rejects.toThrow('开关无效')
    expect(write).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
  })
  it('redacts credentials in client warnings before broadcasting them to settings', async () => {
    const notify = vi.fn()
    const controller = createTextCompatibilityController({ write: enabled => ({ enabled }),
      start: async () => ['Qoder failed: Authorization: Bearer secret-account-token'], notify })
    const result = await controller.set(true)
    expect(result.enabled).toBe(true)
    expect(JSON.stringify(result)).not.toContain('secret-account-token')
    expect(notify).toHaveBeenCalledWith(result)
  })
})
