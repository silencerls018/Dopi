import { beforeEach, expect, it, vi } from 'vitest'
const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: execute }))
import { assertHermesDesktopImports, assertHermesMcpDependencies, MCP_DEPENDENCY_CHECK } from './runtimeDependencies'
beforeEach(() => { execute.mockReset() })
it('checks the selected Python and its environment without installing or contacting a model', async () => {
  execute.mockImplementation((_file, _args, _options, callback) => callback(null, '', ''))
  const env = { PYTHONPATH: 'D:\\中文 项目\\hermes' }
  await assertHermesMcpDependencies('D:\\中文 项目\\Scripts\\python.exe', env)
  expect(execute).toHaveBeenCalledWith('D:\\中文 项目\\Scripts\\python.exe', ['-c', MCP_DEPENDENCY_CHECK],
    { env, windowsHide: true, timeout: 90_000 }, expect.any(Function))
})
it('fails explicitly if the SDK or HTTP transport cannot load', async () => {
  const cause = new Error('missing mcp')
  execute.mockImplementation((_file, _args, _options, callback) => callback(cause))
  await expect(assertHermesMcpDependencies('/opt/oxlyc/bin/python', {})).rejects.toMatchObject({ cause, message: expect.stringContaining('MCP 画布依赖缺失') })
})
it('reports a cold-import timeout separately and retains the process failure for diagnostics', async () => {
  const cause = Object.assign(new Error('execFile cancelled'), { killed: true, signal: 'SIGTERM', code: null })
  execute.mockImplementation((_file, _args, _options, callback) => callback(cause))
  await expect(assertHermesMcpDependencies('/managed/python', {})).rejects.toMatchObject({ cause, message: expect.stringContaining('90 秒内未完成') })
})
it('propagates an update cancellation during the import', async () => {
  const controller = new AbortController()
  const reason = new Error('update cancelled')
  execute.mockImplementation((_file, _args, _options, callback) => {
    controller.abort(reason)
    callback(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' }))
  })
  await expect(assertHermesMcpDependencies('/managed/python', {}, controller.signal)).rejects.toBe(reason)
})
it('checks the candidate backend in an isolated home before touching the old runtime', async () => {
  execute.mockImplementation((_file, _args, _options, callback) => callback(null, '', ''))
  await assertHermesDesktopImports('/managed/python', { PYTHONPATH: '/candidate' })
  expect(execute.mock.calls[0][1]).toEqual(['-B', '-c', expect.stringContaining('TemporaryDirectory')])
  expect(execute.mock.calls[0][2].env).toMatchObject({ PYTHONPATH: '/candidate', HERMES_DISABLE_LAZY_INSTALLS: '1' })
  execute.mockImplementation((_file, _args, _options, callback) => callback(new Error("NameError: name 'Path' is not defined")))
  await expect(assertHermesDesktopImports('/managed/python', {})).rejects.toThrow('旧运行时保持运行')
})
