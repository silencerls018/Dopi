import { afterEach, expect, it, vi } from 'vitest'
import { mediaEntry, nativeVersion } from './inventory'

const inspect = vi.hoisted(() => vi.fn())
const discover = vi.hoisted(() => ({ qoder: vi.fn(), workbuddy: vi.fn() }))
vi.mock('../qoderAgent/service', () => ({ discoverConfiguredQoderEntry: discover.qoder }))
vi.mock('../workbuddyAgent/service', () => ({ discoverConfiguredWorkBuddyEntry: discover.workbuddy }))
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(), execFile: inspect,
}))

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it.each(['qoder', 'workbuddy'] as const)('discovers %s before direct media use without starting a version probe', async provider => {
  const entry = { hostExe: provider, installDir: '.' }
  discover[provider].mockResolvedValueOnce(entry)
  await expect(mediaEntry(provider)).resolves.toBe(entry)
  expect(discover[provider]).toHaveBeenCalledOnce()
  expect(inspect).not.toHaveBeenCalled()
})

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
