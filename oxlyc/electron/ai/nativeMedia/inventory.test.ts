import { afterEach, expect, it, vi } from 'vitest'
import { nativeVersion } from './inventory'

const inspect = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(), execFile: inspect,
}))

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('opts out of self-updates only for Antigravity media version probes', async () => {
  vi.stubEnv('AGY_CLI_DISABLE_AUTO_UPDATE', 'false')
  inspect.mockImplementation((_command, _args, _options, done) => done(null, '1.5.0'))
  for (const provider of ['antigravity', 'qoder'] as const) {
    const entry = { hostExe: provider, installDir: '.' }
    await expect(nativeVersion(entry, provider)).resolves.toBe('1.5.0')
    expect(inspect).toHaveBeenLastCalledWith(provider, ['--version'], expect.objectContaining({
      env: expect.objectContaining({ AGY_CLI_DISABLE_AUTO_UPDATE: provider === 'antigravity' ? 'true' : 'false' }),
    }), expect.any(Function))
  }
  expect(process.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('false')
})
