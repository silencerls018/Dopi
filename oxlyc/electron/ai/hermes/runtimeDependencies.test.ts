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
    { env, windowsHide: true, timeout: 20000 }, expect.any(Function))
})
it('fails explicitly if the SDK or HTTP transport cannot load', async () => {
  execute.mockImplementation((_file, _args, _options, callback) => callback(new Error('missing mcp')))
  await expect(assertHermesMcpDependencies('/opt/oxlyc/bin/python', {})).rejects.toThrow('MCP 画布依赖缺失')
})
it('checks the candidate backend in an isolated home before touching the old runtime', async () => {
  execute.mockImplementation((_file, _args, _options, callback) => callback(null, '', ''))
  await assertHermesDesktopImports('/managed/python', { PYTHONPATH: '/candidate' })
  expect(execute.mock.calls[0][1]).toEqual(['-B', '-c', expect.stringContaining('TemporaryDirectory')])
  expect(execute.mock.calls[0][2].env).toMatchObject({ PYTHONPATH: '/candidate', HERMES_DISABLE_LAZY_INSTALLS: '1' })
  execute.mockImplementation((_file, _args, _options, callback) => callback(new Error("NameError: name 'Path' is not defined")))
  await expect(assertHermesDesktopImports('/managed/python', {})).rejects.toThrow('旧运行时保持运行')
})
