import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerLibtvMcpIpc } from './libtvMcpIpc'

const mocks = vi.hoisted(() => ({ handle: vi.fn(), status: vi.fn(), login: vi.fn(), cancel: vi.fn(), logout: vi.fn(), enable: vi.fn(), sync: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('./libtvMcpAuth', () => ({ libtvMcpStatus: mocks.status, libtvMcpLoginStart: mocks.login, libtvMcpCancelLogin: mocks.cancel, libtvMcpLogout: mocks.logout }))
vi.mock('./libtvMcpStore', () => ({ setLibtvMcpEnabled: mocks.enable }))
vi.mock('./libtvMcpProfiles', () => ({ syncLibtvMcpProfiles: mocks.sync }))
const handler = (name: string) => mocks.handle.mock.calls.find(args => args[0] === 'oxlyc:libtv-mcp:' + name)![1]
beforeEach(() => { vi.resetAllMocks(); registerLibtvMcpIpc() })
describe('LibTV MCP settings IPC', () => {
  it('retries Agent configuration sync when checking an authorized connection', async () => {
    mocks.status.mockResolvedValue({ authorized: true, connected: true })
    mocks.sync.mockImplementationOnce(() => { throw new Error('profile busy') })
    expect(await handler('status')()).toMatchObject({ connected: false })
    expect(await handler('status')()).toMatchObject({ connected: true })
    expect(mocks.sync).toHaveBeenCalledTimes(2)
  })
  it('does not report login success if Agent registration failed', async () => {
    mocks.login.mockResolvedValue({ ok: true })
    mocks.sync.mockImplementation(() => { throw new Error('not ready') })
    expect(await handler('login')()).toMatchObject({ ok: false })
  })
  it('validates toggles and disconnects authorization even if profile sync fails', () => {
    expect(() => handler('set-enabled')(null, 'false')).toThrow()
    expect(mocks.enable).not.toHaveBeenCalled()
    mocks.sync.mockImplementation(() => { throw new Error('not ready') })
    expect(() => handler('logout')()).toThrow()
    expect(mocks.logout).toHaveBeenCalledTimes(1)
  })
})
