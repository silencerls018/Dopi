import { expect, it, vi } from 'vitest'
import { acpSteering } from './acpSteering'
import type { NativeCanvasTurnInput } from './runtime'

it('limits unanswered steering without cancelling, retrying or confirming a late receipt', async () => {
  vi.useFakeTimers()
  try {
    const ready = vi.fn(), controller = new AbortController()
    const channel = acpSteering({ onSteerReady: ready } as unknown as NativeCanvasTurnInput, controller.signal)
    let accepted!: () => void
    const send = vi.fn(() => new Promise<void>(resolve => { accepted = resolve }))
    channel.configure(send)
    expect(ready).not.toHaveBeenCalled()
    channel.started()
    const steer = ready.mock.calls[0][0]
    const rejected = expect(steer('row', '补充')).rejects.toThrow('追加确认超时')
    await vi.advanceTimersByTimeAsync(30_000)
    await rejected
    expect(ready).toHaveBeenLastCalledWith(null)
    accepted()
    await expect(steer('row', '补充')).rejects.toThrow('本轮已结束')
    await channel.finish()
    expect(send).toHaveBeenCalledOnce()
    expect(controller.signal.aborted).toBe(false)
  } finally { vi.useRealTimers() }
})
