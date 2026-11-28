import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ fork: vi.fn() }))
const application = new EventEmitter()
vi.mock('electron', () => ({ utilityProcess: { fork: state.fork }, app: {
  get isPackaged() { return true },
  once: (...args: Parameters<EventEmitter['once']>) => application.once(...args),
  removeListener: (...args: Parameters<EventEmitter['removeListener']>) => application.removeListener(...args),
} }))
import { spawnFlovaLogin } from './flovaLoginProcess'

function fixture() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), postMessage: vi.fn(), kill: vi.fn() })
  state.fork.mockReturnValue(child)
  return child
}
const options = { cwd: '/isolated', env: { NODE_OPTIONS: '--require untrusted.cjs', ELECTRON_RUN_AS_NODE: '1' }, timeoutMs: 30000 }
afterEach(() => { application.removeAllListeners(); vi.useRealTimers(); vi.clearAllMocks() })
describe('Flova utility process lifecycle', () => {
  it('launches on Electron native ABI without Node mode, and drains output before reporting exit', async () => {
    const child = fixture(), output: string[] = [], exited = vi.fn()
    const login = spawnFlovaLogin('/official/flova.exe', options)
    login.onData(chunk => output.push(chunk)); login.onExit(exited)
    expect(state.fork.mock.calls[0][2]).toMatchObject({ stdio: ['ignore', 'pipe', 'ignore'], env: {} })
    child.emit('exit', 0)
    await Promise.resolve(); expect(exited).not.toHaveBeenCalled()
    child.stdout.end('{"code":0}\n')
    await new Promise(resolve => setImmediate(resolve))
    expect(output.join('')).toBe('{"code":0}\n')
    expect(exited).toHaveBeenCalledWith({ exitCode: 0 })
    expect(application.listenerCount('before-quit')).toBe(0)
  })
  it('requests graceful cleanup once and force-stops only its own unresponsive child', async () => {
    vi.useFakeTimers()
    const child = fixture(), login = spawnFlovaLogin('/official/flova.exe', options)
    const completion = login.kill(); void login.kill()
    expect(child.postMessage).toHaveBeenCalledTimes(1)
    expect(child.postMessage).toHaveBeenCalledWith({ action: 'stop' })
    await vi.advanceTimersByTimeAsync(1500)
    expect(child.kill).toHaveBeenCalledTimes(1)
    child.emit('exit', 1); child.stdout.resume(); child.stdout.end()
    await completion
  })
  it('cancels an active login on application shutdown', async () => {
    const child = fixture(), login = spawnFlovaLogin('/official/flova.exe', options)
    application.emit('before-quit')
    expect(child.postMessage).toHaveBeenCalledWith({ action: 'stop' })
    child.emit('exit', 1); child.stdout.resume(); child.stdout.end()
    await login.kill()
  })
})
