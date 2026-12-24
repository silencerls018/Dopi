import { expect, it, vi } from 'vitest'
import { probeMedia } from '../resources/doubao-bridge/bridge.mjs'

const fixture = vi.hoisted(() => ({ connect: vi.fn(), evaluate: vi.fn(), close: vi.fn() }))
vi.mock('../resources/doubao-bridge/upstream/cdp.mjs', () => ({
  cdpStatus: async () => ({ available: true }),
  findChatTarget: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9225/devtools/page/fixture' }),
  CdpClient: class { connect = fixture.connect; evaluate = fixture.evaluate; close = fixture.close },
}))
vi.mock('../resources/doubao-bridge/compatibility.mjs', () => ({ inspectCompatibility: async () => ({ version: 'fixture' }) }))
vi.mock('../resources/doubao-bridge/media.mjs', () => ({ readMediaOptions: async () => ({ image: [], video: [] }) }))

const location = { executablePath: 'fixture.exe', dataDir: 'fixture' }
it('ends a pending handshake even when socket close emits no error', async () => {
  vi.useFakeTimers()
  try {
    fixture.close.mockClear()
    fixture.connect.mockReturnValueOnce(new Promise(() => {}))
    const result = probeMedia(location).catch(error => error)
    await vi.advanceTimersByTimeAsync(6000)
    expect(fixture.close).toHaveBeenCalledOnce()
    expect((await result).message).toContain('连接超时')
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('bounds the final account check after reading the media menu and allows a fresh probe', async () => {
  vi.useFakeTimers()
  try {
    fixture.close.mockClear()
    fixture.evaluate.mockResolvedValueOnce('account').mockResolvedValueOnce('account')
      .mockReturnValueOnce(new Promise(() => {})).mockResolvedValue('account')
    const result = probeMedia(location).catch(error => error)
    await vi.advanceTimersByTimeAsync(6000)
    expect(fixture.evaluate).toHaveBeenCalledTimes(3)
    expect(fixture.close).toHaveBeenCalled()
    expect(await result).toMatchObject({ code: 'DOUBAO_MENU_UNAVAILABLE' })
    await expect(probeMedia(location)).resolves.toMatchObject({ version: 'fixture' })
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})
