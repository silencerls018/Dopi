import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ fork: vi.fn() }))
vi.mock('electron', () => ({ utilityProcess: { fork: state.fork }, app: { isPackaged: true } }))
import { runDepthWorkerProcess } from './depthWorkerProcess'

function fixture() {
  const child = Object.assign(new EventEmitter(), { stderr: new PassThrough() })
  state.fork.mockReturnValue(child); return child
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
describe('depth utility process transport', () => {
  it('uses the bundled worker with no external Node or inherited preload injection', async () => {
    const child = fixture()
    vi.stubEnv('NODE_OPTIONS', '--require attacker.cjs'); vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    const result = runDepthWorkerProcess('/application/depthVideoWorker.js', '/job/input.json')
    expect(state.fork.mock.calls[0].slice(0, 2)).toEqual(['/application/depthVideoWorker.js', ['/job/input.json']])
    expect(state.fork.mock.calls[0][2].env.NODE_OPTIONS).toBeUndefined()
    expect(state.fork.mock.calls[0][2].env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    child.stderr.end(); child.emit('exit', 0)
    await expect(result).resolves.toBeUndefined()
  })
  it('includes late diagnostic output after exit and limits retained diagnostics', async () => {
    const child = fixture()
    const result = runDepthWorkerProcess('/worker.js', '/job.json')
    child.stderr.write('x'.repeat(40000)); child.emit('exit', 9); child.stderr.end('native failure')
    await expect(result).rejects.toThrow('native failure')
    await result.catch(error => expect(error.message.length).toBeLessThan(33000))
  })
  it('translates a DirectML device hang into an actionable error', async () => {
    const child = fixture()
    const result = runDepthWorkerProcess('/worker.js','/job.json',518)
    child.stderr.end('\x1b[31mDmlFusedNode_0_0 ExecuteCommandList HRESULT=0x887A0006\x1b[0m')
    child.emit('exit',1)
    await expect(result).rejects.toThrow(/^显卡在生成深度视频时中断（0x887A0006）。可将推理尺寸调到 392 后重试。$/u)
  })
})
