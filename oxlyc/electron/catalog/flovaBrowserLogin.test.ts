import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const pty = vi.hoisted(() => ({ spawn: vi.fn(), kill: vi.fn(), data: (_chunk: string) => {}, exit: (_event: { exitCode: number }) => {} }))
vi.mock('./flovaLoginProcess', () => ({ spawnFlovaLogin: pty.spawn }))
import { runFlovaBrowserLogin } from './flovaBrowserLogin'

const authUrl = 'https://www.flova.ai/cli/authorize?session_id=fixture'
const openExternal = vi.fn<(_url: string) => Promise<void>>()
const login = () => runFlovaBrowserLogin('flova', { cwd: '/isolated', env: { FLOVA_CONFIG_DIR: '/isolated/config' }, timeoutMs: 30_000, openExternal })
const success = () => { pty.data('\r\n{"code":0,"data":{"token_stored":true}}\r\n'); pty.exit({ exitCode: 0 }) }

beforeEach(() => {
  vi.clearAllMocks(); openExternal.mockResolvedValue()
  pty.spawn.mockImplementation(() => ({ kill: pty.kill, onError: vi.fn(), onData: (callback: typeof pty.data) => { pty.data = callback }, onExit: (callback: typeof pty.exit) => { pty.exit = callback } }))
})
afterEach(() => vi.useRealTimers())

describe('Flova browser authorization', () => {
  it('opens the complete official URL once across terminal chunks and reads the final envelope', async () => {
    const result = login()
    pty.data('\u001b[?25lOpen this URL to authorize Flova CLI:\r\nhttps://www.flova.ai/cli/')
    expect(openExternal).not.toHaveBeenCalled()
    pty.data('authorize?session_id=fixture\r\n\u001b[?25hWaiting for authorization...\r\n')
    success()
    await expect(result).resolves.toEqual({ token_stored: true })
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(authUrl)
    expect(pty.spawn).toHaveBeenCalledWith('flova', { cwd: '/isolated', env: { FLOVA_CONFIG_DIR: '/isolated/config' }, timeoutMs: 30_000 })
  })
  it.each(['http://www.flova.ai/auth', 'https://evil.example/auth', 'https://www.flova.ai.evil.example/auth', 'https://secret@www.flova.ai/auth'])('rejects an untrusted authorization address: %s', async url => {
    const result = login()
    pty.data(`Open this URL to authorize Flova CLI:\r\n${url}\r\n`)
    await expect(result).rejects.toThrow('授权地址')
    expect(openExternal).not.toHaveBeenCalled(); expect(pty.kill).toHaveBeenCalledOnce()
  })
  it('stops authorization if opening the browser fails', async () => {
    openExternal.mockRejectedValue(new Error('OS browser error'))
    const result = login()
    pty.data(`Open this URL to authorize Flova CLI:\n${authUrl}\n`)
    await expect(result).rejects.toThrow('默认浏览器')
    expect(pty.kill).toHaveBeenCalledOnce()
  })
  it('reports CLI failure and permits a fresh attempt', async () => {
    const result = login()
    pty.data('{"code":"authorization_expired","message":"Authorization expired","data":null}\r\n')
    pty.exit({ exitCode: 1 })
    await expect(result).rejects.toThrow('Authorization expired')
    const retry = login(); success()
    await expect(retry).resolves.toEqual({ token_stored: true })
  })
  it('requires a successful CLI envelope and never echoes raw authorization output', async () => {
    const result = login()
    pty.data('token=private-fixture https://www.flova.ai/?private=fixture\r\n')
    pty.exit({ exitCode: 0 })
    await expect(result).rejects.toThrow('浏览器授权未完成')
  })
  it('explains the official CLI deadline as a login timeout', async () => {
    const result = login()
    pty.data('{"code":"internal_error","message":"http: context deadline exceeded","data":null}\n')
    pty.exit({ exitCode: 1 })
    await expect(result).rejects.toThrow('Flova 登录超时')
  })
  it('kills a timed-out CLI and ignores late completion', async () => {
    vi.useFakeTimers()
    const result = login(), rejected = expect(result).rejects.toThrow('登录超时')
    await vi.advanceTimersByTimeAsync(30_000)
    await rejected; expect(pty.kill).toHaveBeenCalledOnce()
    success(); expect(openExternal).not.toHaveBeenCalled()
  })
})
