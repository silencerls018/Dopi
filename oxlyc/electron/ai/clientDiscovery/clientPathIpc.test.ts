import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerClientPathIpc } from './clientPathIpc'
import { readClientPath } from './clientPaths'
import { accountInUse, beginNativeAccountTask, trackAssistantUsage } from '../nativeCanvas/usage'
import type { createCanvasClientSetup } from '../nativeCanvas/clientSetup'
import type { ClientPathStatus } from '../../shared/nativeCanvas'

type Handler = (event: unknown, agent: string, action: string) => Promise<ClientPathStatus>
const host = vi.hoisted(() => ({
  win: { webContents: { mainFrame: {}, isDestroyed: () => false } },
  pick: vi.fn(), validate: vi.fn(), locate: vi.fn(), refresh: vi.fn(), invalidate: vi.fn(),
  handler: undefined as Handler | undefined,
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (_name: string, handler: Handler) => { host.handler = handler } },
  dialog: { showOpenDialog: host.pick },
}))
vi.mock('../../mainWindowRegistry', () => ({ getMainWindow: () => host.win }))
vi.mock('../nativeCanvas/connections', () => ({ locateNativeCanvasClient: host.locate }))
vi.mock('../doubaoAgent/runtime', () => ({ validateDoubaoExecutable: host.validate }))
vi.mock('./windowsClients', async original => ({
  ...await original<typeof import('./windowsClients')>(), discoverWindowsClientPaths: host.refresh,
}))

const event = { sender: host.win.webContents, senderFrame: host.win.webContents.mainFrame }
const invoke = (action: string) => host.handler!(event, 'doubao', action)
const good = 'F:\\中文 路径\\豆包\\app\\Doubao.exe'

describe.runIf(process.platform === 'win32')('client location IPC', () => {
  let root: string
  beforeEach(() => {
    vi.resetAllMocks()
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-path-'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', root)
    registerClientPathIpc({ snapshot: () => ({ clients: {} }) } as ReturnType<typeof createCanvasClientSetup>, host.invalidate)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('rejects a subframe, unsupported app and arbitrary string before opening the picker or writing settings', async () => {
    await expect(host.handler!({ ...event, senderFrame: {} }, 'doubao', 'choose')).rejects.toThrow()
    await expect(host.handler!(event, 'unknown', 'choose')).rejects.toThrow()
    await expect(invoke(good)).rejects.toThrow()
    expect(host.pick).not.toHaveBeenCalled()
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('retains the chosen executable on invalid selection, cancellation and fallback, until explicitly reset', async () => {
    host.pick.mockResolvedValue({ filePaths: [good] })
    host.validate.mockResolvedValueOnce(good).mockResolvedValue(null)
    host.locate.mockResolvedValueOnce({ path: good })
    expect(await invoke('choose')).toEqual({ configured: good, resolved: good })
    await expect(invoke('choose')).rejects.toThrow(/Doubao\.exe/i)
    host.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect((await invoke('choose')).cancelled).toBe(true)
    expect(readClientPath('doubao')).toBe(good)
    expect(host.invalidate).toHaveBeenCalledOnce()
    const moved = 'E:\\moved\\Doubao.exe'
    host.locate.mockResolvedValue({ path: moved })
    expect(await invoke('refresh')).toEqual({ configured: good, resolved: moved })
    expect(host.refresh).toHaveBeenCalledWith('doubao', true)
    expect(await invoke('auto')).toEqual({ configured: '', resolved: moved })
    expect(readClientPath('doubao')).toBe('')
    expect(accountInUse('doubao')).toBe(false)
  })

  it('protects active canvas and media operations and releases the lock when the dialog fails', async () => {
    for (const release of [() => trackAssistantUsage('doubao', 'canvas'), () => beginNativeAccountTask('doubao')]) {
      const finish = release()
      try { await expect(invoke('choose')).rejects.toThrow() } finally { finish() }
    }
    expect(host.pick).not.toHaveBeenCalled()
    host.pick.mockRejectedValueOnce(new Error('dialog failed'))
    await expect(invoke('choose')).rejects.toThrow('dialog failed')
    expect(accountInUse('doubao')).toBe(false)
    expect(host.invalidate).not.toHaveBeenCalled()
  })
})
