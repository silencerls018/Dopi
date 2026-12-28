import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBotProfileStartup, registerBotIpc } from './botIpc'
import { ensureBuiltinBotProfiles, prepareFreshBotSkills } from './botProfileStore'
import { registerDesktopBotIpc } from './desktopBotIpc'

vi.mock('./desktopBotIpc', () => ({ registerDesktopBotIpc: vi.fn() }))
vi.mock('./botProfileStore', () => ({ prepareFreshBotSkills: vi.fn(), ensureBuiltinBotProfiles: vi.fn() }))
beforeEach(() => vi.resetAllMocks())

describe('desktop bot profile startup', () => {
  it('registers IPC without disk work and joins early requests to one installation', async () => {
    registerBotIpc()
    expect(registerDesktopBotIpc).toHaveBeenCalledOnce()
    expect(prepareFreshBotSkills).not.toHaveBeenCalled()
    expect(ensureBuiltinBotProfiles).not.toHaveBeenCalled()
    const startup = createBotProfileStartup(new AbortController().signal)
    vi.mocked(prepareFreshBotSkills).mockResolvedValue(undefined)
    const first = startup.ensureReady()
    expect(startup.ensureReady()).toBe(first)
    expect(startup.pending).toBe(first)
    expect(ensureBuiltinBotProfiles).not.toHaveBeenCalled()
    await first
    expect(startup.pending).toBeUndefined()
    await startup.ensureReady()
    expect(prepareFreshBotSkills).toHaveBeenCalledOnce()
    expect(ensureBuiltinBotProfiles).toHaveBeenCalledOnce()
  })

  it('retries a failed preparation and never starts the repair step during quit', async () => {
    const controller = new AbortController()
    const startup = createBotProfileStartup(controller.signal)
    vi.mocked(prepareFreshBotSkills).mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined)
    await expect(startup.ensureReady()).rejects.toThrow('disk')
    expect(startup.pending).toBeUndefined()
    const retry = startup.ensureReady()
    controller.abort()
    await expect(retry).rejects.toMatchObject({ name: 'AbortError' })
    expect(prepareFreshBotSkills).toHaveBeenCalledTimes(2)
    expect(ensureBuiltinBotProfiles).not.toHaveBeenCalled()
    expect(startup.pending).toBeUndefined()
  })
})
